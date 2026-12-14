import 'dotenv/config';
import { createApiApp } from './app.ts';

const PORT = Number(process.env.PORT) || 3001;
const app = createApiApp({ mountRoot: false });

app.listen(PORT, '0.0.0.0', () => {
  console.log(`EscapeCAD API running on http://0.0.0.0:${PORT}`);
});
