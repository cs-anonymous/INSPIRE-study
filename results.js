const responsesBody = document.getElementById('responses-body')
const responsesHeader = document.getElementById('responses-header')
const responseCount = document.getElementById('response-count')
const errorMessage = document.getElementById('results-error')
const METHODS = ['Human', 'ScorePerformer', 'VirtuosoNet', 'PianoTransformer', 'PianoFlow', 'INSPIRE']
const METHOD_COLUMNS = {
  Human: 'human',
  ScorePerformer: 'score_performer',
  VirtuosoNet: 'virtuoso_net',
  PianoTransformer: 'piano_transformer',
  PianoFlow: 'piano_flow',
  INSPIRE: 'inspire',
}

function cell(value) {
  const result = document.createElement('td')
  result.textContent = value == null ? '' : String(value)
  return result
}

function secondsText(value) {
  return Number(value ?? 0).toFixed(1)
}

try {
  const response = await fetch('/api/results')
  if (!response.ok) throw new Error('无法读取服务端数据库。')
  const data = await response.json()
  const answers = data.responses ?? []
  const header = responsesHeader.querySelector('tr')
  for (const method of METHODS) {
    for (const dimension of ['tempo', 'expression']) {
      const heading = document.createElement('th')
      heading.textContent = `${method} ${dimension}`
      header.append(heading)
    }
  }
  for (const label of ['片段秒数合计', '聆听秒数合计', '播放秒数合计', '答题用时秒']) {
    const heading = document.createElement('th')
    heading.textContent = label
    header.append(heading)
  }

  responsesBody.replaceChildren(...answers.map(item => {
    const row = document.createElement('tr')
    row.append(
      cell(item.participant_id),
      cell(item.question_number),
      cell(`${item.work_title} · ${item.excerpt}`),
    )
    for (const method of METHODS) {
      const prefix = METHOD_COLUMNS[method]
      row.append(cell(item[`${prefix}_tempo_rating`]), cell(item[`${prefix}_expression_rating`]))
    }
    row.append(
      cell(secondsText(item.clip_duration_seconds)),
      cell(secondsText(item.distinct_listened_seconds)),
      cell(secondsText(item.playback_seconds)),
      cell(secondsText(item.response_seconds)),
    )
    return row
  }))
  responseCount.textContent = `${answers.length} 道题记录`
} catch (error) {
  errorMessage.textContent = error.message
  errorMessage.hidden = false
}
