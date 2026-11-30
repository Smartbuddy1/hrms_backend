import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const folder = fileURLToPath(new URL('../ai-service/', import.meta.url));
const python = fileURLToPath(new URL(process.platform === 'win32'
  ? '../ai-service/.venv/Scripts/python.exe' : '../ai-service/.venv/bin/python', import.meta.url));
const child = spawn(python, ['-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', '8001'], {
  cwd: folder, stdio: 'inherit', env: process.env, windowsHide: true,
});
child.on('error', () => { console.error('Cannot start the AI service. Install backend/ai-service/requirements.txt in backend/ai-service/.venv.'); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
process.on('SIGINT', () => child.kill());
process.on('SIGTERM', () => child.kill());
