// The page reads the device and the variant of its frame from the query, and answers through the
// page SDK that /lab/sdk.js installs as window.lab.
const query = new URLSearchParams(location.search);
const variant = query.get('variant') ?? 'list';
document.getElementById('device').textContent = query.get('device') ?? 'none';
document.getElementById('variant').textContent = variant;
document.getElementById('layout').className = variant === 'board' ? 'board' : 'list';

document.getElementById('vote-board').addEventListener('click', async () => {
  const saved = document.getElementById('saved');
  try {
    const answer = await window.lab.answer({ item: 'main', kind: 'choice', value: 'board' });
    saved.textContent = `Saved for ${answer.person}`;
  } catch (err) {
    saved.textContent = `Not saved: ${err instanceof Error ? err.message : String(err)}`;
  }
});
