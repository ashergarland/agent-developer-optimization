import { createServer } from 'node:http';
import { loadConfig } from './config.js';

const config = loadConfig();

const server = createServer((request, response) => {
  if (request.url === config.healthPath) {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  response.writeHead(404, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ error: 'not_found' }));
});

server.listen(config.port, '0.0.0.0', () => {
  process.stdout.write(
    `${JSON.stringify({
      event: 'server_started',
      address: '0.0.0.0',
      port: config.port,
      healthPath: config.healthPath,
    })}\n`,
  );
});
