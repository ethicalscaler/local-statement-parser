import { importPositions, type ParseRequest } from "../lib/parser/index";

self.onmessage = async (event: MessageEvent<ParseRequest>) => {
  self.postMessage(await importPositions(event.data));
};
self.postMessage({ ready: true });
