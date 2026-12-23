export interface RuntimeConfig {
  port: number;
  healthPath: '/healthz';
}

function parsePort(rawPort: string): number {
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`Invalid runtime port: ${rawPort}`);
  }
  return port;
}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  return {
    port: parsePort(environment.PORT ?? '3000'),
    healthPath: '/healthz',
  };
}
