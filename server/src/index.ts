import { app } from './app.ts';
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
app.listen(port, '0.0.0.0', () => console.log(`WellLoop server listening on port ${port}`));
