// The recorder server of the example project, on env PORT. It answers the sign-in path and the
// notes API from answers.json. Every other path gets a page that calls the notes API from the
// browser, where the recorder sees the answer.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const answers = JSON.parse(readFileSync(new URL('./answers.json', import.meta.url), 'utf8'));
const PAGE = '<!doctype html><html><body><p>Acme</p><script>fetch("/v1/notes?page=1")</script></body></html>';
const port = Number(process.env.PORT);
if (!Number.isInteger(port) || port <= 0) throw new Error(`PORT must be a port number, not "${process.env.PORT}"`);

function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': type });
  res.end(body);
}

createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  if (path === '/ready') send(res, 200, 'text/plain', 'ok');
  else if (path === '/auth/demo') send(res, 200, 'application/json', JSON.stringify(answers.session));
  else if (path === '/v1/notes') send(res, 200, 'application/json', JSON.stringify(answers.notes));
  else send(res, 200, 'text/html', PAGE);
}).listen(port, '127.0.0.1');
