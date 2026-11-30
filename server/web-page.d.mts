import type { IncomingMessage, ServerResponse } from 'node:http';

export default function webPage(req: IncomingMessage, res: ServerResponse): Promise<void>;
