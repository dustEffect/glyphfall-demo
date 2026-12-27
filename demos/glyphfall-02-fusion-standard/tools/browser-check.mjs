// Observe the actual page over DevTools, using a wall-clock deadline instead of virtual time.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const [browser, profile, budgetText, url, noSwiftshader] = process.argv.slice(2);
const budget = Number(budgetText);
const args = ['--headless=new', `--user-data-dir=${profile}`, '--no-first-run'];
if (noSwiftshader !== '1') args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
args.push('--ignore-gpu-blocklist', '--window-size=1280,720', '--remote-debugging-port=0', url);
console.log(`Browser: ${browser}`);
console.log(`Command: ${[browser, ...args].join(' ')}`);
const child = spawn(browser, args, { stdio: 'ignore' });
let exited = false;
let spawnError;
child.on('error', (error) => { spawnError = error; exited = true; });
child.on('exit', () => { exited = true; });
const deadline = Date.now() + budget;
let socket;
let lastReport;

async function connect() {
  while (Date.now() < deadline && !exited) {
    try {
      const port = (await readFile(`${profile}/DevToolsActivePort`, 'utf8')).split('\n')[0];
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = targets.find((target) => target.type === 'page'
        && (target.url.startsWith('http://127.0.0.1:') || target.url.startsWith('http://localhost:')));
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(100);
  }
  throw spawnError ?? new Error('Browser did not open a debuggable page before the deadline.');
}

function evaluate() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DevTools did not respond before the deadline.')),
      Math.max(1, deadline - Date.now()));
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== 1) return;
      clearTimeout(timer);
      if (message.error || message.result?.exceptionDetails) reject(new Error('DevTools evaluation failed.'));
      else resolve(message.result?.result?.value);
    };
    socket.send(JSON.stringify({
      id: 1, method: 'Runtime.evaluate',
      params: { expression: "document.querySelector('#probe, #demo-report')?.textContent || ''", returnByValue: true },
    }));
  });
}

function valid(report) {
  if ('webgl2' in report) {
    return report.webgl2 && report.readback?.ok && report.three?.ok && !report.errors?.length;
  }
  return report.ready === true && report.frameMeanLuma > 0.02 && report.counts?.drawCalls > 0
    && Array.isArray(report.consoleErrors) && !report.consoleErrors.length
    && Array.isArray(report.glslErrors) && !report.glslErrors.length;
}

try {
  const websocketUrl = await connect();
  socket = new WebSocket(websocketUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DevTools connection timed out.')),
      Math.max(1, deadline - Date.now()));
    socket.onopen = () => { clearTimeout(timer); resolve(); };
    socket.onerror = () => { clearTimeout(timer); reject(new Error('Could not connect to browser DevTools.')); };
  });
  while (Date.now() < deadline && !exited) {
    const text = await evaluate();
    if (text) {
      try { lastReport = JSON.parse(text); } catch {}
      if (lastReport && (lastReport.ready || 'webgl2' in lastReport)) {
        console.log(JSON.stringify(lastReport));
        if (!valid(lastReport)) throw new Error('Browser report failed acceptance checks.');
        break;
      }
    }
    await sleep(100);
  }
  if (!lastReport || !valid(lastReport)) {
    if (lastReport) console.log(JSON.stringify(lastReport));
    throw new Error('Browser did not produce a ready, non-black report before the deadline.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  socket?.close();
  child.kill();
  await new Promise((resolve) => {
    if (exited) resolve();
    else child.once('exit', resolve);
  });
}
