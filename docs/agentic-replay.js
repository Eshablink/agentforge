const $ = id => document.getElementById(id);
function display(record) {
  $('expected').textContent = JSON.stringify(record.expected, null, 2);
  $('answer').textContent = record.actual.answer;
  $('source').textContent = 'Source: ' + (record.actual.source ?? 'None');
  $('trace').replaceChildren(...record.actual.trace.map(item => {
    const li = document.createElement('li'); li.textContent = item; return li;
  }));
  $('checks').replaceChildren(...Object.entries(record.checks).map(([name, pass]) => {
    const li = document.createElement('li'); li.textContent = (pass ? 'PASS — ' : 'FAIL — ') + name; return li;
  }));
  $('loading').textContent = (record.passed ? 'Passed' : 'Failed') + ' · ' + record.actual.attempts + ' tool attempt(s)';
}
try {
  const response = await fetch('./agentic-results.json');
  if (!response.ok) throw new Error('Report unavailable');
  const report = await response.json();
  $('passed').textContent = report.passed + '/' + report.total;
  report.results.forEach((record, index) => {
    const option = document.createElement('option'); option.value = index;
    option.textContent = record.id + ' · ' + (record.question || '(empty input)');
    $('cases').append(option);
  });
  $('cases').disabled = false;
  $('cases').addEventListener('change', () => display(report.results[Number($('cases').value)]));
  display(report.results[0]);
} catch {
  $('loading').textContent = 'Could not load the recorded report. Use the JSON link or run the local evaluation.';
}
