import { buildErp, listen } from '@erp/core';
import { crm } from '@erp/module-crm';
import { hr } from '@erp/module-hr';
import { accounting } from '@erp/module-accounting';
import { inventory } from '@erp/module-inventory';
import { sales } from '@erp/module-sales';
import { purchasing } from '@erp/module-purchasing';

/** The only file that knows every module. Adding a module = import it here. */
export const ALL_MODULES = [crm, hr, accounting, inventory, sales, purchasing];

if (import.meta.main) {
  const erp = buildErp({ dbFile: process.env.DB_FILE ?? 'erp.db', modules: ALL_MODULES, seed: process.env.SEED !== '0' });
  const port = Number(process.env.PORT ?? 3000);
  listen(erp.handler, port);
  console.log(`ERP API on :${port} (modules: ${erp.modules.map((m) => m.name).join(', ')})`);
}
