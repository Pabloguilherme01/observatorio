import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const govHost = 'source-audit.test.gov.br';
const server = createServer((request, response) => {
  const status = Number(new URL(request.url, 'http://localhost').searchParams.get('status')) || 200;
  response.writeHead(status, { 'content-type': 'text/plain' });
  response.end('simulated source response');
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const sourceUrl = status => `http://127.0.0.1:${address.port}/?status=${status}`;
const govUrl = status => `http://${govHost}:${address.port}/?status=${status}`;

function readHosts() {
  return fs.readFileSync('/etc/hosts', 'utf8');
}

function writeHosts(contents) {
  const next = contents.endsWith('\n') ? contents : `${contents}\n`;
  try {
    fs.writeFileSync('/etc/hosts', next);
    return;
  } catch (error) {
    if (error?.code !== 'EACCES' && error?.code !== 'EPERM') throw error;
  }
  execFileSync('sudo', ['-n', 'tee', '/etc/hosts'], { input: next, stdio: ['pipe', 'pipe', 'pipe'] });
}

function hostsWithoutGov(contents) {
  return contents
    .split('\n')
    .filter(line => !line.split(/\s+/).includes(govHost))
    .join('\n')
    .replace(/\n*$/, '\n');
}

function addGovHost() {
  const current = readHosts();
  const mapped = current.split('\n').some(line => line.split(/\s+/).includes('127.0.0.1') && line.split(/\s+/).includes(govHost));
  if (mapped) return;
  writeHosts(`${hostsWithoutGov(current).replace(/\n*$/, '\n')}127.0.0.1 ${govHost}\n`);
}

function removeGovHost() {
  const current = readHosts();
  if (!current.split('\n').some(line => line.split(/\s+/).includes(govHost))) return;
  writeHosts(hostsWithoutGov(current));
}

function runAuditUrl(url, strict = false, extraEnv = {}) {
  const env = { ...process.env, SOURCE_AUDIT_URLS: url, SOURCE_AUDIT_ATTEMPTS: '1', SOURCE_AUDIT_TIMEOUT_MS: '1000', ...extraEnv };
  delete env.SOURCE_AUDIT_STRICT;
  if (!Object.prototype.hasOwnProperty.call(extraEnv, 'SOURCE_AUDIT_NETWORK_WARNING_HOSTS')) {
    delete env.SOURCE_AUDIT_NETWORK_WARNING_HOSTS;
  }
  if (strict) env.SOURCE_AUDIT_STRICT = 'true';
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/audit-sources.mjs'], { cwd: root, env, encoding: 'utf8' });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', statusCode => resolve({ status: statusCode, stdout, stderr }));
  });
}

function runAudit(status, strict = false) {
  return runAuditUrl(sourceUrl(status), strict);
}

try {
  const temporaryOutage = await runAudit(503);
  assert.equal(temporaryOutage.status, 0, temporaryOutage.stderr);
  assert.match(temporaryOutage.stdout, /WARN 503/);

  const strictOutage = await runAudit(503, true);
  assert.equal(strictOutage.status, 1, 'monitor estrito deve falhar em 5xx persistente');
  assert.match(strictOutage.stdout, /FAIL 503/);

  const missingSource = await runAudit(404);
  assert.equal(missingSource.status, 1, 'link inexistente deve falhar mesmo fora do modo estrito');
  assert.match(missingSource.stdout, /FAIL 404/);

  const healthySource = await runAudit(200);
  assert.equal(healthySource.status, 0, healthySource.stderr);
  assert.match(healthySource.stdout, /PASS 200/);

  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const probeAddress = probe.address();
  const unavailableUrl = `http://127.0.0.1:${probeAddress.port}/`;
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));

  const networkWarning = await runAuditUrl(unavailableUrl);
  assert.equal(networkWarning.status, 0, 'falha de rede não deve bloquear PR/deploy em modo normal');
  assert.match(networkWarning.stdout, /WARN .*unreachable: fetch failed \[ECONNREFUSED\]/);

  const strictNetworkOutage = await runAuditUrl(unavailableUrl, true);
  assert.equal(strictNetworkOutage.status, 1, 'monitor estrito deve falhar em indisponibilidade de rede persistente');
  assert.match(strictNetworkOutage.stdout, /FAIL .*unreachable: fetch failed \[ECONNREFUSED\]/);

  addGovHost();
  const resolved = await lookup(govHost, { family: 4 });
  assert.equal(resolved.address, '127.0.0.1', 'o host de teste *.gov.br precisa resolver só para localhost');
  const govUnreachable = `http://${govHost}:${probeAddress.port}/`;

  const strictGovNetwork = await runAuditUrl(govUnreachable, true);
  assert.equal(strictGovNetwork.status, 0, strictGovNetwork.stdout + strictGovNetwork.stderr);
  assert.match(strictGovNetwork.stdout, /WARN .*unreachable: fetch failed \[ECONNREFUSED\]/);
  assert.match(strictGovNetwork.stdout, /"toleratedNetworkWarnings": 1/);
  assert.match(strictGovNetwork.stdout, /"errors": 0/);

  const strictGovMissing = await runAuditUrl(govUrl(404), true);
  assert.equal(strictGovMissing.status, 1, '404 em *.gov.br continua erro no modo estrito');
  assert.match(strictGovMissing.stdout, /FAIL 404/);

  const strictGovGone = await runAuditUrl(govUrl(410), true);
  assert.equal(strictGovGone.status, 1, '410 em *.gov.br continua erro no modo estrito');
  assert.match(strictGovGone.stdout, /FAIL 410/);

  const strictGovOutage = await runAuditUrl(govUrl(503), true);
  assert.equal(strictGovOutage.status, 1, '5xx em *.gov.br continua erro no modo estrito');
  assert.match(strictGovOutage.stdout, /FAIL 503/);

  const strictGovForbidden = await runAuditUrl(govUrl(403), true);
  assert.equal(strictGovForbidden.status, 0, strictGovForbidden.stdout + strictGovForbidden.stderr);
  assert.match(strictGovForbidden.stdout, /WARN 403/);

  const strictGovNetworkBlocking = await runAuditUrl(govUnreachable, true, { SOURCE_AUDIT_NETWORK_WARNING_HOSTS: '' });
  assert.equal(strictGovNetworkBlocking.status, 1, 'lista vazia restaura a falha estrita de rede');
  assert.match(strictGovNetworkBlocking.stdout, /FAIL .*unreachable: fetch failed \[ECONNREFUSED\]/);

  const strictExactHostOnly = await runAuditUrl(govUnreachable, true, { SOURCE_AUDIT_NETWORK_WARNING_HOSTS: 'www.gov.br' });
  assert.equal(strictExactHostOnly.status, 1, 'hostname exato não tolera outros subdomínios');
  assert.match(strictExactHostOnly.stdout, /FAIL .*unreachable/);

  console.log('PASS política da auditoria separa links quebrados, 5xx e falha de rede fora de *.gov.br');
} finally {
  removeGovHost();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
