const sessionsBody = document.getElementById('sessions-body')
const responsesBody = document.getElementById('responses-body')
const sessionCount = document.getElementById('session-count')
const responseCount = document.getElementById('response-count')
const errorMessage = document.getElementById('results-error')

function cell(value) {
  const result = document.createElement('td')
  result.textContent = value == null ? '' : String(value)
  return result
}

function dateText(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString()
}

try {
  const response = await fetch('/api/results')
  if (!response.ok) throw new Error('无法读取服务端数据库。')
  const data = await response.json()
  const sessions = data.sessions ?? []
  const answers = data.responses ?? []
  sessionsBody.replaceChildren(...sessions.map(session => {
    const row = document.createElement('tr')
    row.append(
      cell(session.id), cell(session.status), cell(session.experience), cell(dateText(session.started_at)),
      cell(dateText(session.completed_at)), cell(session.wall_clock_seconds == null ? '' : Number(session.wall_clock_seconds).toFixed(1)),
      cell(`${session.response_count} / ${session.total_questions}`),
    )
    return row
  }))
  responsesBody.replaceChildren(...answers.map(item => {
    const row = document.createElement('tr')
    row.append(
      cell(item.participant_id), cell(item.question_number), cell(item.corpus),
      cell(`${item.work_title} · ${item.excerpt}`), cell(item.audio_label), cell(item.method),
      cell(item.rhythm_rating), cell(item.expression_rating), cell(Number(item.clip_duration_seconds).toFixed(1)),
      cell(Number(item.distinct_listened_seconds).toFixed(1)), cell(Number(item.playback_seconds).toFixed(1)),
      cell(item.playback_finished ? '是' : '否'), cell(item.play_count),
      cell(Number(item.response_seconds).toFixed(1)), cell(dateText(item.submitted_at)),
    )
    return row
  }))
  sessionCount.textContent = `${sessions.length} 人次`
  responseCount.textContent = `${answers.length} 条评分`
} catch (error) {
  errorMessage.textContent = error.message
  errorMessage.hidden = false
}
