import fs from 'node:fs';

import path from 'node:path';

const registryPath = path.join(process.cwd(), 'src/data/sourceRegistry.ts');

const sourceText = fs.readFileSync(registryPath, 'utf8');

const registryUrls = [...new Set([...sourceText.matchAll(/url:\s*'(https?:\/\/[^']+)'/g)].map(match => match[1]))];

const testUrls = process.env.SOURCE_AUDIT_URLS?.split(',').map(url => url.trim()).filter(Boolean);

const urls = testUrls?.length ? [...new Set(testUrls)] : registryUrls;

const results = [];

const concurrency = Number(process.env.SOURCE_AUDIT_CONCURRENCY || 4);

const attempts = Number(process.env.SOURCE_AUDIT_ATTEMPTS || 2);

const timeoutMs = Number(process.env.SOURCE_AUDIT_TIMEOUT_MS || 8000);

// Falha pura de rede (sem status HTTP) nestes hosts permanece aviso mesmo com SOURCE_AUDIT_STRICT.
// Runners do GitHub não completam o fetch para www.gov.br; 404, 410 e 5xx continuam erro.
// Lista vazia desliga a tolerância. Padrão: *.sufixo ou hostname exato, separados por vírgula.
const networkWarningHostPatterns = (process.env.SOURCE_AUDIT_NETWORK_WARNING_HOSTS ?? '*.gov.br')
  .split(',')
  .map(pattern => pattern.trim().toLowerCase())
  .filter(Boolean);

function hostMatchesPattern(hostname, pattern) {
  const host = hostname.toLowerCase();
  if (pattern.startsWith('*.')) {
    const suffix = pattern.slice(2);
    return suffix.length > 0 && (host === suffix || host.endsWith(`.${suffix}`));
  }
  return host === pattern;
}

function isToleratedNetworkHost(url) {
  try {
    const hostname = new URL(url).hostname;
    return networkWarningHostPatterns.some(pattern => hostMatchesPattern(hostname, pattern));
  } catch {
    return false;
  }
}

function collectCauseCodes(error) {
  const codes = [];
  const seen = new Set();
  const queue = [error];
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);
    if (typeof current.code === 'string' && current.code) codes.push(current.code);
    if (current.cause) queue.push(current.cause);
    if (Array.isArray(current.errors)) queue.push(...current.errors);
  }
  return [...new Set(codes)];
}

function describeNetworkError(error) {
  if (!(error instanceof Error)) return String(error);
  const codes = collectCauseCodes(error);
  if (codes.length) return `${error.message} [${codes.join(' ')}]`;
  const cause = error.cause;
  if (typeof cause === 'string' && cause) return `${error.message} [${cause}]`;
  if (cause instanceof Error && cause.message) return `${error.message} [${cause.message}]`;
  return error.message;
}

async function checkOnce(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'observatorio-aguas-lindas-source-audit/1.0' },
    });
    return { url, status: response.status, ms: Date.now() - started };
  } catch (error) {
    return { url, status: null, ms: Date.now() - started, error: describeNetworkError(error) };
  } finally {
    clearTimeout(timeout);
  }
}

async function check(url) {
  let last = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    last = await checkOnce(url);
    // Sucesso ou erro de cliente (4xx) é um resultado definitivo.
    if (last.status !== null && last.status < 500) break;
    if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, 1500));
  }
  results.push(last);
}

for (let index = 0; index < urls.length; index += concurrency) {
  await Promise.all(urls.slice(index, index + concurrency).map(check));
}

const strictAvailability = process.env.SOURCE_AUDIT_STRICT === 'true';

const serverWarnings = results.filter(item => item.status !== null && item.status >= 500);

const networkWarnings = results.filter(item => item.status === null);

const toleratedNetworkWarnings = networkWarnings.filter(item => isToleratedNetworkHost(item.url));

const blockingNetworkWarnings = networkWarnings.filter(item => !isToleratedNetworkHost(item.url));

const errors = strictAvailability ? [...serverWarnings, ...blockingNetworkWarnings] : [];

const clientWarnings = results.filter(item => item.status >= 400 && item.status < 500);

const missingSources = results.filter(item => item.status === 404 || item.status === 410);

for (const item of results.sort((a, b) => a.url.localeCompare(b.url))) {
  if (item.status === null) {
    const severity = strictAvailability && !isToleratedNetworkHost(item.url) ? 'FAIL' : 'WARN';
    console.log(severity, item.url, 'unreachable:', item.error);
  } else if (item.status >= 500 && strictAvailability) console.log('FAIL', item.status, item.url);
  else if (item.status >= 500) console.log('WARN', item.status, item.url, '(fonte externa temporariamente indisponível)');
  else if (item.status === 404 || item.status === 410) console.log('FAIL', item.status, item.url);
  else if (item.status >= 400) console.log('WARN', item.status, item.url);
  else console.log('PASS', item.status, item.url);
}

console.log(JSON.stringify({
  checked: results.length,
  reachable: results.filter(item => item.status !== null && item.status < 400).length,
  clientWarnings: clientWarnings.length,
  missingSources: missingSources.length,
  networkWarnings: networkWarnings.length,
  toleratedNetworkWarnings: toleratedNetworkWarnings.length,
  networkWarningHosts: networkWarningHostPatterns,
  serverWarnings: serverWarnings.length,
  strictAvailability,
  errors: errors.length,
}, null, 2));

if (errors.length || missingSources.length) process.exit(1);
