import fs from 'node:fs';
import path from 'node:path';

fs.rmSync(path.resolve('.output'), { recursive: true, force: true });
