import { app } from './http.js';
import { Ledger } from './ledger.js';

const port = Number(process.env.PORT ?? 3000);
const ledger = new Ledger(process.env.BORROWEROPS_DB ?? 'demo.sqlite');
if (ledger.list().every(c => c.status === 'new')) {
  for (const id of ['M-101', 'M-102', 'M-105', 'M-106', 'M-107']) ledger.propose(id);
}
app(ledger).listen(port, '127.0.0.1', () => {
  console.log('BorrowerOps · http://127.0.0.1:' + port);
});
