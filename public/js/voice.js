;(() => {
  'use strict'
  const voiceKey = 'assistente-ia-voice'
  const micBtn = document.getElementById('mic-btn')
  const voiceBtn = document.getElementById('voice-toggle')
  const input = document.getElementById('message')
  const composer = document.getElementById('chat-form')
  const sendBtn = composer?.querySelector('button:not(#mic-btn)')
  const hero = document.querySelector('.hero')

  const MIC_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>'
  const STOP_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>'

  // ---------- Saída de voz (Text-to-Speech pt-BR) ----------
  const hasTTS = 'speechSynthesis' in window
  let voiceEnabled = hasTTS && localStorage.getItem(voiceKey) === '1'

  function updateVoiceButton() {
    if (!voiceBtn) return
    voiceBtn.setAttribute('aria-pressed', String(voiceEnabled))
    voiceBtn.title = hasTTS
      ? (voiceEnabled ? 'Desativar resposta por voz' : 'Ativar resposta por voz')
      : 'Leitura por voz indisponível neste navegador'
  }

  function cleanForSpeech(text) {
    return String(text || '')
      .replace(/```[\s\S]*?```/g, 'Veja o bloco de código no chat.')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_#•⚠]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 650)
  }

  function pickPortugueseVoice() {
    const voices = window.speechSynthesis.getVoices() || []
    return (
      voices.find(v => /^pt-BR/i.test(v.lang) && /google|microsoft|luciana|francisca|maria/i.test(v.name)) ||
      voices.find(v => /^pt-BR/i.test(v.lang)) ||
      voices.find(v => /^pt/i.test(v.lang)) ||
      null
    )
  }

  let speakingNow = false
  window.isAssistantSpeaking = () => speakingNow

  window.stopAssistantSpeech = () => {
    if (!hasTTS) return
    speakingNow = false
    window.speechSynthesis.cancel()
    hero?.classList.remove('speaking')
  }

  window.speakAssistantReply = text => {
    if (!hasTTS || !voiceEnabled) return
    const spoken = cleanForSpeech(text)
    if (!spoken) return
    window.speechSynthesis.cancel()
    const utter = new SpeechSynthesisUtterance(spoken)
    utter.lang = 'pt-BR'
    utter.rate = 1.04
    const voice = pickPortugueseVoice()
    if (voice) utter.voice = voice
    utter.onstart = () => { speakingNow = true; hero?.classList.add('speaking') }
    utter.onend = () => { speakingNow = false; hero?.classList.remove('speaking') }
    utter.onerror = () => { speakingNow = false; hero?.classList.remove('speaking') }
    window.speechSynthesis.speak(utter)
  }

  if (voiceBtn) {
    voiceBtn.addEventListener('click', () => {
      if (!hasTTS) {
        if (typeof toast === 'function') toast('Leitura por voz indisponível neste navegador.')
        return
      }
      voiceEnabled = !voiceEnabled
      try { localStorage.setItem(voiceKey, voiceEnabled ? '1' : '0') } catch {}
      if (!voiceEnabled) window.stopAssistantSpeech()
      updateVoiceButton()
      if (typeof toast === 'function') {
        toast(voiceEnabled ? 'Resposta por voz ativada.' : 'Resposta por voz desativada.')
      }
    })
    updateVoiceButton()
  }

  // ---------- Entrada por microfone (MediaRecorder + Gemini /api/transcribe) ----------
  if (!micBtn) return

  let recorder = null
  let stream = null
  let chunks = []
  let timer = null
  let seconds = 0
  let savedPlaceholder = ''
  let transcribing = false

  function fmtTime(s) {
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  }

  function setRecordingUI(active) {
    micBtn.classList.toggle('listening', active)
    composer?.classList.toggle('recording', active)
    micBtn.setAttribute('aria-pressed', String(active))
    micBtn.innerHTML = active ? STOP_SVG : MIC_SVG
    micBtn.title = active ? 'Parar gravação e enviar' : 'Gravar áudio'
    if (active) {
      seconds = 0
      if (input) {
        savedPlaceholder = input.placeholder
        input.required = false
        input.placeholder = '🔴 Gravando 0:00… clique em Enviar ou no quadrado'
      }
      clearInterval(timer)
      timer = setInterval(() => {
        seconds++
        if (input) input.placeholder = `🔴 Gravando ${fmtTime(seconds)}… clique em Enviar ou no quadrado`
      }, 1000)
    } else {
      clearInterval(timer)
      timer = null
      if (input) {
        input.required = true
        if (savedPlaceholder) input.placeholder = savedPlaceholder
      }
    }
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onloadend = () => {
        const result = String(reader.result || '')
        const idx = result.indexOf(',')
        resolve(idx >= 0 ? result.slice(idx + 1) : result)
      }
      reader.onerror = () => reject(new Error('Falha ao ler o áudio gravado.'))
      reader.readAsDataURL(blob)
    })
  }

  function stopTracks() {
    if (stream) {
      for (const track of stream.getTracks()) track.stop()
      stream = null
    }
  }

  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      const msg = 'Gravação de áudio indisponível neste navegador/endereço (use HTTPS ou localhost).'
      console.warn('[voice]', msg)
      if (typeof toast === 'function') toast(msg)
      return
    }
    window.stopAssistantSpeech?.()
    const beforePh = input?.placeholder || ''
    micBtn.classList.add('listening')
    if (input) input.placeholder = 'Solicitando acesso ao microfone…'
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
    } catch (err) {
      console.error('[voice] getUserMedia error:', err)
      micBtn.classList.remove('listening')
      if (input && beforePh) input.placeholder = beforePh
      const msg = err?.name === 'NotAllowedError'
        ? 'Permissão do microfone negada. Libere no cadeado da barra de endereço.'
        : `Erro ao abrir microfone (${err?.name || 'desconhecido'}).`
      if (typeof toast === 'function') toast(msg)
      return
    }

    try {
      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
      const mimeType = preferredTypes.find(t => MediaRecorder.isTypeSupported?.(t)) || ''
      chunks = []
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)

      recorder.ondataavailable = e => {
        if (e.data && e.data.size > 0) chunks.push(e.data)
      }

      recorder.onerror = e => {
        console.error('[voice] MediaRecorder error:', e)
        stopTracks()
        setRecordingUI(false)
        if (typeof toast === 'function') toast('Erro durante a gravação de áudio.')
      }

      recorder.onstop = async () => {
        const actualMime = recorder?.mimeType || mimeType || 'audio/webm'
        stopTracks()
        setRecordingUI(false)

        const blob = new Blob(chunks, { type: actualMime })
        chunks = []
        if (blob.size < 400) {
          if (typeof toast === 'function') toast('Áudio muito curto. Tente falar um pouco mais.')
          return
        }

        transcribing = true
        micBtn.disabled = true
        const prevPh = input?.placeholder || ''
        if (input) input.placeholder = 'Transcrevendo áudio…'
        if (typeof toast === 'function') toast('Transcrevendo seu áudio…')

        try {
          const audioBase64 = await blobToBase64(blob)
          const headers = { 'Content-Type': 'application/json', ...(await window.authHeaders?.()) }
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers,
            body: JSON.stringify({ audio_base64: audioBase64, mime_type: actualMime }),
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok) throw new Error(data.detail || 'Falha ao transcrever áudio.')
          const text = String(data.text || '').trim()
          if (!text) {
            if (typeof toast === 'function') toast('Não consegui ouvir fala no áudio. Tente falar mais perto do microfone.')
            return
          }
          if (typeof send === 'function') {
            if (input) input.value = ''
            void send(text)
          } else if (input) {
            input.value = text
          }
        } catch (err) {
          console.error('[voice] transcribe error:', err)
          if (typeof toast === 'function') toast(err?.message || 'Erro ao transcrever áudio.')
        } finally {
          transcribing = false
          micBtn.disabled = false
          if (input && prevPh) input.placeholder = prevPh
        }
      }

      if (input && beforePh) input.placeholder = beforePh
      recorder.start()
      setRecordingUI(true)
      if (typeof toast === 'function') toast('🔴 Gravando… clique em Enviar (➤) ou no quadrado para mandar.')
    } catch (err) {
      console.error('[voice] recorder start error:', err)
      stopTracks()
      setRecordingUI(false)
      if (input && beforePh) input.placeholder = beforePh
      if (typeof toast === 'function') toast(`Falha ao iniciar gravação (${err?.name || err?.message || 'erro'}).`)
    }
  }

  micBtn.addEventListener('click', () => {
    if (transcribing) return
    if (recorder && recorder.state === 'recording') {
      recorder.stop()
      return
    }
    void startRecording()
  })

  // Permite enviar o áudio gravado também clicando no aviãozinho (ou apertando Enter).
  if (sendBtn) {
    sendBtn.addEventListener('click', e => {
      if (recorder && recorder.state === 'recording') {
        e.preventDefault()
        e.stopImmediatePropagation()
        recorder.stop()
      }
    }, true)
  }
  if (composer) {
    composer.addEventListener('submit', e => {
      if (recorder && recorder.state === 'recording') {
        e.preventDefault()
        e.stopImmediatePropagation()
        recorder.stop()
      }
    }, true)
  }
})()
