import { bootstrapDatabase } from '../src/db/init.js';
import { getDb, closeDatabase } from '../src/db/index.js';
import * as productService from '../src/services/productService.js';
import * as bomService from '../src/services/bomService.js';
import * as workOrderService from '../src/services/workOrderService.js';
import * as dashboardService from '../src/services/dashboardService.js';

bootstrapDatabase();
const db = getDb();

const tables = db
  .prepare(
    `SELECT name FROM sqlite_master WHERE type='table'
     AND name IN ('products','boms','bom_items','work_orders','purchase_orders','kit_orders','work_order_shipments')
     ORDER BY name`
  )
  .all()
  .map((t) => t.name);
console.log('phase2 tables:', tables.join(', '));

const mat = db.prepare(`SELECT id, material_code FROM materials WHERE status=1 LIMIT 1`).get();
if (!mat) {
  console.log('SKIP flow: no materials');
  closeDatabase();
  process.exit(0);
}

const code = `P-SMOKE-${Date.now().toString().slice(-6)}`;
const product = productService.createProduct({
  productCode: code,
  productName: '冒烟测试产品',
  category: 'PCBA',
  materialId: mat.id,
});
const bom = bomService.createBom(
  {
    bomName: `BOM-${code}`,
    version: 'V1',
    productId: product.id,
    items: [{ materialCode: mat.material_code, quantity: 2 }],
  },
  1
);
const wo = workOrderService.createWorkOrder(
  { productId: product.id, bomId: bom.id, planQty: 5, customerProject: 'smoke', smtFactory: '重庆基地' },
  1
);
const dash = dashboardService.getDashboardSummary();
console.log('OK product', product.productCode, 'bom', bom.id, 'wo', wo.orderNo, 'ready', wo.materialReady);
console.log('dashboard products', dash.counts.products);
closeDatabase();
