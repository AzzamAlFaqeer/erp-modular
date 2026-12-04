import { crm } from '@erp/module-crm';
import { hr } from '@erp/module-hr';
import { accounting } from '@erp/module-accounting';
import { inventory } from '@erp/module-inventory';
import { sales } from '@erp/module-sales';
import { purchasing } from '@erp/module-purchasing';

/** The only place that knows every module. Adding a module = import it here. */
export const ALL_MODULES = [crm, hr, accounting, inventory, sales, purchasing];
