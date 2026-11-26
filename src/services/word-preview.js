import { parentPort, workerData } from 'node:worker_threads';
import WordExtractor from 'word-extractor';

const document = await new WordExtractor().extract(Buffer.from(workerData));
const preview = [document.getHeaders(), document.getBody(), document.getTextboxes(), document.getFootnotes(), document.getEndnotes()]
  .filter(Boolean).join('\n\n');
parentPort.postMessage(preview.slice(0, 100000));
