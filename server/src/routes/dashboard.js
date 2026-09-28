const express = require('express');
const { get, all } = require('../db');
const { today } = require('../validate');

const router = express.Router();

router.get('/', (req, res) => {
  const totals = all(
    `SELECT m.id, m.name, m.code, m.unit, m.price_per_unit, m.min_stock,
            IFNULL(SUM(CASE sm.type WHEN 'in' THEN sm.quantity WHEN 'out' THEN -sm.quantity ELSE sm.quantity END), 0) AS total
     FROM minerals m LEFT JOIN stock_movements sm ON sm.mineral_id = m.id
     GROUP BY m.id ORDER BY m.name`
  );
  // Tonnage only sums tonne-denominated products; bagged SKUs are counted separately.
  const stockTonnage = totals.filter((t) => t.unit === 't').reduce((acc, t) => acc + t.total, 0);
  const bagUnits = totals.filter((t) => t.unit !== 't').reduce((acc, t) => acc + t.total, 0);
  const stockValue = totals.reduce((acc, t) => acc + t.total * t.price_per_unit, 0);
  const lowStock = totals.filter((t) => t.min_stock > 0 && t.total < t.min_stock);

  const openOrders = get(`SELECT COUNT(*) AS c FROM orders WHERE status IN ('draft','confirmed')`).c;
  // Overdue as the invoice list flags it: past its due date (a California
  // date) and not yet paid in full.
  const unpaid = get(
    `SELECT IFNULL(SUM(t.total - t.paid), 0) AS amount, COUNT(*) AS c,
            IFNULL(SUM(CASE WHEN t.overdue THEN t.total - t.paid END), 0) AS overdue_amount,
            IFNULL(SUM(t.overdue), 0) AS overdue_c FROM (
       SELECT (SELECT IFNULL(SUM(quantity * unit_price), 0) FROM invoice_items WHERE invoice_id = i.id) AS total,
              (SELECT IFNULL(SUM(amount), 0) FROM payments WHERE invoice_id = i.id) AS paid,
              (IFNULL(i.due_date, '') <> '' AND i.due_date < ?) AS overdue
       FROM invoices i WHERE i.status IN ('unpaid','partial')
     ) t`,
    today()
  );
  const inTransit = get(`SELECT COUNT(*) AS c FROM shipments WHERE status = 'in_transit'`).c;
  const scheduledShipments = get(`SELECT COUNT(*) AS c FROM shipments WHERE status = 'scheduled'`).c;
  const equipmentDown = get(`SELECT COUNT(*) AS c FROM equipment WHERE status != 'operational'`).c;
  const pendingExpenses = get(
    `SELECT COUNT(*) AS c, IFNULL(SUM(amount), 0) AS amount FROM expenses WHERE status = 'pending'`
  );
  // §6: escalated = no recorded decision in 48 h (the clock restarts on each
  // approval action); an executive can then complete the approval alone.
  const escalatedExpenses = get(
    `SELECT COUNT(*) AS c FROM expenses e WHERE e.status = 'pending'
       AND julianday('now') - julianday(IFNULL(
             (SELECT MAX(ea.created_at) FROM expense_approvals ea WHERE ea.expense_id = e.id),
             IFNULL(e.submitted_at, e.created_at))) >= 2`
  );
  const lateExpenses = get(
    `SELECT COUNT(*) AS c FROM expenses WHERE status = 'pending' AND late_submission = 1`
  );
  const draftExpenses = get(`SELECT COUNT(*) AS c FROM expenses WHERE status = 'draft'`);

  const monthStart = today().slice(0, 7) + '-01';
  const monthProduction = get('SELECT IFNULL(SUM(quantity), 0) AS q FROM production_records WHERE date >= ?', monthStart).q;

  // Production by month, last 6 calendar months including the current one.
  const months = [];
  const [thisYear, thisMonth] = today().split('-').map(Number);
  for (let i = 5; i >= 0; i--) {
    months.push(new Date(Date.UTC(thisYear, thisMonth - 1 - i, 1)).toISOString().slice(0, 7));
  }
  const grouped = all(
    `SELECT substr(date, 1, 7) AS ym, SUM(quantity) AS q FROM production_records WHERE date >= ? GROUP BY ym`,
    `${months[0]}-01`
  );
  const byMonth = new Map(grouped.map((g) => [g.ym, g.q]));
  const productionByMonth = months.map((ym) => ({ month: ym, quantity: byMonth.get(ym) || 0 }));

  const recentMovements = all(
    `SELECT sm.id, sm.type, sm.quantity, sm.date, sm.source, sm.reference,
            m.name AS mineral, w.name AS warehouse
     FROM stock_movements sm
     JOIN minerals m ON m.id = sm.mineral_id
     JOIN warehouses w ON w.id = sm.warehouse_id
     ORDER BY sm.date DESC, sm.id DESC LIMIT 8`
  );

  const upcomingShipments = all(
    `SELECT s.id, s.shipment_number, s.status, s.scheduled_date, s.destination, s.tonnage, c.name AS customer
     FROM shipments s LEFT JOIN customers c ON c.id = s.customer_id
     WHERE s.status IN ('scheduled', 'in_transit')
     ORDER BY s.scheduled_date, s.id LIMIT 6`
  );

  res.json({
    kpis: {
      stockTonnage,
      bagUnits,
      stockValue,
      openOrders,
      unpaidAmount: unpaid.amount,
      unpaidCount: unpaid.c,
      overdueInvoiceAmount: unpaid.overdue_amount,
      overdueInvoiceCount: unpaid.overdue_c,
      inTransit,
      scheduledShipments,
      equipmentDown,
      monthProduction,
      pendingExpenseCount: pendingExpenses.c,
      pendingExpenseAmount: pendingExpenses.amount,
      escalatedExpenseCount: escalatedExpenses.c,
      lateExpenseCount: lateExpenses.c,
      draftExpenseCount: draftExpenses.c,
    },
    lowStock,
    productionByMonth,
    recentMovements,
    upcomingShipments,
  });
});

// What's happening: the newest lines on every company's timeline — a lead
// arriving, a sample requested, a quote sent or answered, a call logged —
// so the dashboard reads as the company's week, not just the viewer's list.
router.get('/feed', (req, res) => {
  res.json(all(
    `SELECT a.id, a.kind, a.summary, a.happened_at, a.customer_id, c.name AS customer, u.full_name AS by
       FROM customer_activities a JOIN customers c ON c.id = a.customer_id LEFT JOIN users u ON u.id = a.created_by
      ORDER BY a.happened_at DESC, a.id DESC LIMIT 30`
  ));
});

module.exports = router;
