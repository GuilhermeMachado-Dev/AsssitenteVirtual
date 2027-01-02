'use strict'

// A autorização da agenda dura somente enquanto esta página está aberta.
let calendarConnection = null
const calendarButton = $('connect-calendar')
const calendarStatus = $('calendar-status')

window.isCalendarConnected = () => Boolean(calendarConnection?.token)

window.resetCalendar = () => {
  calendarConnection = null
  calendarDays.clear()
  calendarButton.hidden = true
  calendarStatus.textContent = ''
}
window.enableCalendar = (user, authApi) => {
  const connection = {user, token:null, calendars:null, loading:new Set(), errors:new Set()}
  calendarConnection = connection
  calendarButton.hidden = false
  calendarButton.textContent = 'Conectar Google Agenda'
  calendarStatus.textContent = 'Calendário principal desconectado'
  calendarButton.onclick = async () => {
    try {
      calendarButton.disabled = true
      if (!connection.token) {
        const provider = new authApi.GoogleAuthProvider()
        provider.addScope('https://www.googleapis.com/auth/calendar.events')
        provider.addScope('https://www.googleapis.com/auth/calendar.calendarlist.readonly')
        provider.setCustomParameters({login_hint:user.email, prompt:'consent'})
        const result = await authApi.reauthenticateWithPopup(user,provider)
        if (calendarConnection !== connection) return
        connection.token = authApi.GoogleAuthProvider.credentialFromResult(result)?.accessToken
        if (!connection.token) throw new Error('auth')
        connection.calendars = null
      }
      calendarDays.delete(day)
      connection.errors.delete(day)
      await window.refreshCalendarDay(day)
    } catch {
      if (calendarConnection === connection) calendarStatus.textContent = 'Conexão não concluída. Use a mesma conta e permita acesso ao Google Agenda.'
    } finally { calendarButton.disabled = false }
  }
}

async function listUserCalendars(c) {
  if (c.calendars) return c.calendars
  try {
    const res = await fetch('https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&fields=items(id,summary,primary,selected)', {
      headers: {Authorization: 'Bearer ' + c.token},
    })
    if (!res.ok) return [{id:'primary', summary:'Principal', primary:true}]
    const data = await res.json()
    const list = (data.items || []).filter(item => item.primary || item.selected)
    c.calendars = list.length ? list : [{id:'primary', summary:'Principal', primary:true}]
    return c.calendars
  } catch {
    return [{id:'primary', summary:'Principal', primary:true}]
  }
}

window.updateGoogleCalendarEvent = async record => {
  const c = calendarConnection
  if (!c?.token || !record.googleEventId) return {ok:false, reason:'not_synced'}
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const startIso = new Date(`${record.day}T${record.start}:00`).toISOString()
  const endIso = new Date(`${record.day}T${record.end}:00`).toISOString()
  try {
    const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(record.googleEventId)}`, {
      method: 'PATCH',
      headers: {Authorization: 'Bearer ' + c.token, 'Content-Type': 'application/json'},
      body: JSON.stringify({
        summary: record.title,
        description: record.description || '',
        start: {dateTime: startIso, timeZone},
        end: {dateTime: endIso, timeZone},
      }),
    })
    if (!response.ok) return {ok:false, status:response.status}
    calendarDays.delete(record.day)
    void window.refreshCalendarDay(record.day)
    return {ok:true}
  } catch {
    return {ok:false, reason:'network'}
  }
}

window.deleteGoogleCalendarEvent = async (googleEventId, eventDay) => {
  const c = calendarConnection
  if (!c?.token || !googleEventId) return {ok:false, reason:'not_synced'}
  try {
    const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(googleEventId)}`, {
      method: 'DELETE',
      headers: {Authorization: 'Bearer ' + c.token},
    })
    if (!response.ok && response.status !== 404 && response.status !== 410) {
      return {ok:false, status:response.status}
    }
    if (eventDay) {
      calendarDays.delete(eventDay)
      void window.refreshCalendarDay(eventDay)
    }
    return {ok:true}
  } catch {
    return {ok:false, reason:'network'}
  }
}

window.createGoogleCalendarEvent = async record => {
  const c = calendarConnection
  if (!c?.token) return {ok:false, reason:'not_connected'}
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const startIso = new Date(`${record.day}T${record.start}:00`).toISOString()
  const endIso = new Date(`${record.day}T${record.end}:00`).toISOString()
  try {
    const response = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + c.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        summary: record.title,
        description: record.description || '',
        start: {dateTime: startIso, timeZone},
        end: {dateTime: endIso, timeZone},
      }),
    })
    if (!response.ok) {
      const errData = await response.json().catch(() => ({}))
      const apiMsg = errData?.error?.message || `HTTP ${response.status}`
      console.error('Google Calendar create failed:', response.status, errData)
      if ([401, 403].includes(response.status)) {
        c.token = null
        calendarDays.clear()
        calendarButton.textContent = 'Reconectar Google Agenda'
        calendarStatus.textContent = 'Reconecte o Google Agenda e autorize a criação de eventos.'
        renderAgenda(); renderTimeline()
      }
      return {ok:false, status:response.status, message:apiMsg}
    }
    const created = await response.json()
    calendarDays.delete(record.day)
    void window.refreshCalendarDay(record.day)
    return {ok:true, id:created.id, htmlLink:created.htmlLink}
  } catch {
    return {ok:false, reason:'network'}
  }
}

window.refreshCalendarDay = async selected => {
  const c = calendarConnection
  if (!c?.token) return
  calendarButton.textContent = 'Atualizar Google Agenda'
  if (calendarDays.has(selected)) {
    const cached = calendarDays.get(selected)
    if(day===selected) calendarStatus.textContent = cached.length ? `Google Agenda (${cached.length})` : 'Sem compromissos neste dia'
    return
  }
  if (c.errors.has(selected)) {
    if(day===selected) calendarStatus.textContent = 'Falha ao consultar o Google Agenda. Tente atualizar.'
    return
  }
  if(day===selected) calendarStatus.textContent = 'Consultando o Google Agenda…'
  if (c.loading.has(selected)) return
  c.loading.add(selected)
  const start = new Date(selected+'T00:00:00')
  const end = new Date(start)
  end.setDate(end.getDate()+1)
  const rows = []
  const seen = new Set()
  try {
    const calendars = await listUserCalendars(c)
    if (calendarConnection !== c) return
    for (const cal of calendars) {
      const query = new URLSearchParams({timeMin:start.toISOString(),timeMax:end.toISOString(),singleEvents:'true',orderBy:'startTime',timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,fields:'nextPageToken,items(id,summary,start,end,status)'})
      do {
        const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.id)}/events?`+query,{headers:{Authorization:'Bearer '+c.token}})
        if (calendarConnection !== c) return
        if (!response.ok) {
          if (cal.primary || cal.id === 'primary') throw new Error(String(response.status))
          break
        }
        const data = await response.json()
        for (const item of data.items || []) {
          if (item.status === 'cancelled') continue
          const allDay = !!item.start?.date
          if (allDay && !(item.start.date <= selected && selected < item.end.date)) continue
          const gid = 'google:' + item.id
          if (seen.has(gid)) continue
          seen.add(gid)
          const from = new Date(item.start.dateTime)
          const to = new Date(item.end.dateTime)
          const clock = d => clockText(d.getHours()*60+d.getMinutes())
          rows.push({google:true,id:gid,title:item.summary || 'Ocupado',day:selected,allDay,
            description: cal.primary ? '' : (cal.summary || ''),
            start:allDay || from<=start ? '00:00' : clock(from),
            end:allDay || to>=end ? '24:00' : clock(to)})
        }
        if (!data.nextPageToken) break
        query.set('pageToken',data.nextPageToken)
      } while (calendarConnection === c)
    }
    if (calendarConnection !== c) return
    calendarDays.set(selected,rows)
    if (day===selected) {
      calendarStatus.textContent = rows.length ? `Google Agenda (${rows.length})` : 'Sem compromissos neste dia'
      renderAgenda();renderTimeline();checkAgendaReminders?.();renderAlerts?.()
    }
  } catch (err) {
    if (calendarConnection !== c) return
    c.errors.add(selected)
    if (['401','403'].includes(err.message)) {
      c.token = null
      calendarDays.clear()
      calendarButton.textContent = 'Reconectar Google Agenda'
      calendarStatus.textContent = 'Confira a autorização de leitura do Google Agenda.'
      renderAgenda();renderTimeline()
    } else if(day===selected) calendarStatus.textContent = 'Falha ao consultar o Google Agenda. Tente atualizar.'
  } finally { c.loading.delete(selected) }
}

async function answerCalendarQuestion(text, selected) {
  const q = text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  if (!/agenda|calendario|compromissos/.test(q) || !/quais|mostrar|mostr[ae]|consultar|tenho|informacoes|listar|o que|proximos dias/.test(q)) return null
  if (!calendarConnection?.token) return 'Abra a Agenda e selecione “Conectar Google Agenda” para consultar seus compromissos reais.'
  const count = /proximos dias|semana/.test(q) ? 7 : 1
  const cursor = dateOf(selected)
  if (/amanha/.test(q)) cursor.setDate(cursor.getDate()+1)
  const lines = []
  for (let i=0;i<count;i++) {
    const date = dateKey(cursor)
    await window.refreshCalendarDay(date)
    if (!calendarDays.has(date)) return 'Ainda não consegui consultar todo o período. Atualize a conexão na Agenda e tente novamente.'
    for (const event of calendarDays.get(date)) lines.push(dateLabel(date)+' · '+(event.allDay?'Dia inteiro':event.start+'–'+event.end)+' · '+event.title)
    cursor.setDate(cursor.getDate()+1)
  }
  return lines.length ? 'No seu Google Agenda:\n'+lines.join('\n') : 'Seu calendário principal não tem compromissos nesse período.'
}
