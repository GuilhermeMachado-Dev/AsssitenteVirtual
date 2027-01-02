'use strict'

// Renderizador leve e seguro de Markdown para DOM (sem innerHTML).
window.renderMarkdown = function renderMarkdown(source) {
  const frag = document.createDocumentFragment()
  const text = String(source || '').replace(/\r\n/g, '\n')
  const lines = text.split('\n')

  let i = 0
  while (i < lines.length) {
    const line = lines[i]

    // Bloco de código ```lang ... ```
    if (line.trim().startsWith('```')) {
      const codeLines = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      const pre = document.createElement('pre')
      const code = document.createElement('code')
      code.textContent = codeLines.join('\n')
      pre.append(code)
      frag.append(pre)
      continue
    }

    // Linha em branco
    if (!line.trim()) {
      i++
      continue
    }

    // Título (#, ##, ###)
    const heading = line.match(/^#{1,3}\s+(.+)$/)
    if (heading) {
      const h = document.createElement('h4')
      appendInline(h, heading[1])
      frag.append(h)
      i++
      continue
    }

    // Lista não ordenada (- , * , • )
    if (/^\s*(?:[-*•])\s+/.test(line)) {
      const ul = document.createElement('ul')
      while (i < lines.length && /^\s*(?:[-*•])\s+/.test(lines[i])) {
        const li = document.createElement('li')
        appendInline(li, lines[i].replace(/^\s*(?:[-*•])\s+/, ''))
        ul.append(li)
        i++
      }
      frag.append(ul)
      continue
    }

    // Lista numerada (1. )
    if (/^\s*\d+\.\s+/.test(line)) {
      const ol = document.createElement('ol')
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const li = document.createElement('li')
        appendInline(li, lines[i].replace(/^\s*\d+\.\s+/, ''))
        ol.append(li)
        i++
      }
      frag.append(ol)
      continue
    }

    // Parágrafo normal (agrupa linhas seguidas até linha vazia ou novo bloco)
    const p = document.createElement('p')
    let first = true
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^\s*(?:[-*•])\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      if (!first) p.append(document.createElement('br'))
      appendInline(p, lines[i])
      first = false
      i++
    }
    frag.append(p)
  }

  return frag
}

function appendInline(target, text) {
  const tokenRe = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))/g
  let last = 0
  let match
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      target.append(document.createTextNode(text.slice(last, match.index)))
    }
    const token = match[0]
    if (token.startsWith('`')) {
      const code = document.createElement('code')
      code.textContent = token.slice(1, -1)
      target.append(code)
    } else if (token.startsWith('**')) {
      const strong = document.createElement('strong')
      strong.textContent = token.slice(2, -2)
      target.append(strong)
    } else if (token.startsWith('*')) {
      const em = document.createElement('em')
      em.textContent = token.slice(1, -1)
      target.append(em)
    } else if (match[2] && match[3]) {
      const a = document.createElement('a')
      a.textContent = match[2]
      a.href = match[3]
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      target.append(a)
    }
    last = tokenRe.lastIndex
  }
  if (last < text.length) {
    target.append(document.createTextNode(text.slice(last)))
  }
}
