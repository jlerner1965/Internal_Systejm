// Demo seed modeled on the AragoCor Minerals Stockton, CA operation:
// marine aragonite cargo discharged at the Port of Stockton, dried and screened
// on site, sold in bulk (GEO offtake), super sacks and 50 lb bags. Figures are
// drawn from the April–July 2026 payment schedules; personnel logins are demo
// accounts — change every password after first sign-in.
const { get, run, N } = require('./db');
const { hashPassword } = require('./auth');
const svc = require('./services');

function isoDaysFromToday(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}
const daysAgo = (n) => isoDaysFromToday(-n);
const daysAhead = (n) => isoDaysFromToday(n);

function monthOffset(n) {
  const d = new Date();
  const m = new Date(d.getFullYear(), d.getMonth() + n, 1);
  return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`;
}

// ---- shared: budgets, plan tables, Phase 2 intake ---------------------------
// Used by both the demo and the go-live seed so practice and production run
// the same policy behavior. Only Equipment and FOB & Freight have sourced
// caps; the other four are "Needs a number" placeholders ($0, not enforced)
// until an admin sets them — confirmed with management 2026-08-25.
function seedBudgets(siteCode, offsets) {
  const BUDGETS = [
    ['Equipment', 50000, 'estimate',
      'Operating model allowance pending Shane’s equipment sheet (the $25,000 conveyor proposal vs the $78,000 memo is unresolved).'],
    ['FOB & Freight', 215389, 'confirmed',
      'CEILING(($5,319,323 obligation − $150,000 paid) / 24 months) — Operating Model, Site Inputs H / payment schedules.'],
    ['Processing Supplies', 0, 'needs_number', 'Cap not set — was a $35,000 unsourced placeholder, cleared 2026-08 pending an admin-set cap.'],
    ['Marketing', 0, 'needs_number', 'Cap not set — was a $5,000 unsourced placeholder, cleared 2026-08 pending an admin-set cap.'],
    ['Travel & Entertainment', 0, 'needs_number', 'Cap not set — was a $5,000 unsourced placeholder, cleared 2026-08 pending an admin-set cap.'],
    ['Other Operating', 0, 'needs_number', 'Cap not set — was a $60,000 unsourced placeholder, cleared 2026-08 pending an admin-set cap.'],
  ];
  for (const offset of offsets) {
    for (const [category, amount, status, note] of BUDGETS) {
      run(
        'INSERT INTO budgets (site_code, category, month, amount, source_status, source_note) VALUES (?, ?, ?, ?, ?, ?)',
        siteCode, category, monthOffset(offset), amount, status, note
      );
    }
  }
}

// Plan module seed for Stockton: the operating-model figures that used to
// live only in the Excel workbook, each with its source status and note.
// Also creates the Phase 2 buildout intake — DRAFT capital expenses (not
// submitted; Shane completes them when his equipment sheet arrives) and the
// equipment schedule rows linked to them.
function seedStocktonPlan(siteCode, shaneUserId) {
  const inputs = [
    ['opening_run_rate', '1500', 't/month', 'confirmed', 'GEO invoices Apr–Jun 2026 (1,500 t/month at $260/t).'],
    ['target_run_rate', '3000', 't/month', 'confirmed', 'Business plan v1.1 / operating model target.'],
    ['ramp_begins_month', '2026-11', 'month', 'estimate', 'Business plan phases: Phase 2 (package & scale) in months 4–6.'],
    ['target_reached_month', '2027-06', 'month', 'estimate', 'Business plan: full ramp by mid-2027.'],
    ['inventory_build', '200', 't/month', 'estimate', 'Operating model working assumption.'],
    ['pct_bags_50lb', '20', '%', 'estimate', 'Scenario B target mix: 600 t of 3,000 t.'],
    ['pct_super_sacks', '25', '%', 'estimate', 'Scenario B target mix: 750 t of 3,000 t.'],
    ['pct_bulk', '55', '%', 'estimate', 'Scenario B target mix: 1,500 t GEO base load; remainder held as bulk/fines.'],
    ['weight_50lb_bag', '50', 'lb', 'confirmed', 'Product definition — 50 lb poly bag, 40 bags per short ton.'],
    ['weight_super_sack', '2000', 'lb', 'estimate', 'Catalog lists ~1 t sacks — confirm actual fill weight.'],
    ['cargo_tonnage_on_hand', '32850', 't', 'estimate', 'April schedule: $44,676 unloading at $1.36/t ≈ 32,850 t discharged; survey adjustment pending.'],
    ['cost_unloading_stacking', '1.36', '$/t', 'confirmed', 'April payment schedule — LSI unloading & stacking at $1.36/t.'],
    ['cost_super_sack_filling', '10.00', '$/t', 'confirmed', 'LSI filling line — $10/t (576 t in June: $5,760, 7/15 schedule).'],
    ['cost_inbound_outbound', '4.00', '$/t', 'confirmed', 'July schedule — LSI inbound/outbound handling at $4.00/t.'],
    ['cost_50lb_bagging', null, '$/t', 'needs_number', 'No quote — carried at zero in the core model; a CRITICAL open check.'],
    ['cost_cargo_commission', '1.64', '$/t', 'estimate', 'DMCT $54,000 total over ~32,850 t ≈ $1.64/t.'],
  ];
  for (const [key, value, unit, status, note] of inputs) {
    run(
      `INSERT INTO site_inputs (site_code, input_key, value, unit, source_status, source_note) VALUES (?, ?, ?, ?, ?, ?)`,
      siteCode, key, N(value), unit, status, note
    );
  }

  const markets = [
    ['GEO (bulk offtake)', 100, 260, 'confirmed', 'Invoices 2026003–2026006 — 1,500 t/month at $260/t ($240/t in April).'],
    ['Agriculture', 0, null, 'needs_number', 'OMRI application filed; no evidenced price.'],
    ['Construction', 0, null, 'needs_number', 'No evidenced price.'],
    ['Industrial', 0, null, 'needs_number', 'Water-treatment / industrial channel; no evidenced price.'],
    ['Retail 50 lb', 0, null, 'needs_number', 'No quoted bag price — $8.50–12.00/bag wholesale is the model’s unverified range.'],
  ];
  for (const [market, pct, price, status, note] of markets) {
    run(
      `INSERT INTO site_markets (site_code, market, pct_tons, price_per_ton, source_status, source_note) VALUES (?, ?, ?, ?, ?, ?)`,
      siteCode, market, pct, N(price), status, note
    );
  }

  run(
    `INSERT INTO site_obligations (site_code, fob_cargo_total, ocean_freight_total, source_status, source_note)
     VALUES (?, 3077040, 2242283, 'confirmed', 'FOB cargo $3,077,040 + ocean freight $2,242,283 = $5,319,323 landed obligation (payment schedules / operating model).')`,
    siteCode
  );

  // Phase 2 buildout intake — draft expenses (category Equipment, capital) for
  // the items known so far. NOT submitted: they wait for Shane's sheet.
  const PHASE2 = [
    ['2× new conveyors', 18000, 'estimate', 'PA Conveyor Supplier',
      'Two new conveyors to replace the $6,000/mo LSI rental — itemized $25,000 proposal (incl. shipping); pays back in ~4 months and supports the 3,000 t/mo buildout.', '2026-09'],
    ['Shipping of conveyors from PA', 7000, 'estimate', 'Freight carrier (TBD)',
      'Freight for the two conveyors from the PA supplier — estimate from the $25,000 itemized proposal.', '2026-09'],
    ['Bag house', null, 'needs_number', null,
      'Dust control required at higher throughput — no quote yet; Shane’s equipment sheet to supply figure.', null],
    ['Automated bagging system (super sacks)', null, 'needs_number', null,
      'Super sack automation for the 3,000 t/mo model — resolves the $25,000 proposal vs $78,000 memo; no verified quote yet.', null],
    ['50 lb bagging line', null, 'needs_number', null,
      '50 lb retail line — carried at zero in the core model (CRITICAL open check); no quote yet.', null],
    ['Palletizer', null, 'needs_number', null,
      'Palletizing for the 50 lb channel — no quote yet; Shane’s equipment sheet to supply figure.', null],
  ];
  for (const [item, amount, status, vendor, purpose, plannedMonth] of PHASE2) {
    const expenseId = svc.createExpense(
      {
        date: new Date().toISOString().slice(0, 10), vendor, category: 'Equipment', amount,
        is_capital: true, purpose, site_code: siteCode, source_status: status,
      },
      shaneUserId,
      { draft: true }
    );
    run(
      `INSERT INTO equipment_schedule (site_code, item, planned_month, cost, source_status, source_note, expense_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      siteCode, item, N(plannedMonth), N(amount), status,
      'Phase 2 buildout intake — completed from Shane’s equipment sheet on arrival.', expenseId
    );
  }
}

function seedDemoData() {
  // ---- users ----------------------------------------------------------------
  const addUser = (username, password, fullName, role) =>
    Number(
      run(
        'INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)',
        username, hashPassword(password), fullName, role
      ).lastInsertRowid
    );
  addUser('admin', 'admin123', 'System Administrator', 'admin');
  const uDonald = { id: addUser('donald', 'donald123', 'Donald (Executive)', 'admin'), role: 'admin' };
  const uAmit = { id: addUser('amit', 'amit123', 'Amit (Executive)', 'admin'), role: 'admin' };
  const uShane = { id: addUser('shane', 'shane123', 'Shane (Site Lead — Stockton)', 'manager'), role: 'manager' };
  const uNick = { id: addUser('nick', 'nick123', 'Nick (Finance)', 'manager'), role: 'manager' };
  const uAndrew = { id: addUser('andrew', 'andrew123', 'Andrew (Marketing)', 'staff'), role: 'staff' };

  // ---- products -------------------------------------------------------------
  const addMineral = (name, code, grade, unit, price, minStock, description) =>
    Number(
      run(
        'INSERT INTO minerals (name, code, grade, unit, price_per_unit, min_stock, description) VALUES (?, ?, ?, ?, ?, ?, ?)',
        name, code, grade, unit, price, minStock, description
      ).lastInsertRowid
    );
  const pRaw = addMineral('Aragonite — Raw Cargo', 'ARG-RAW', 'As-discharged, moist', 't', 161.94, 1000,
    'Marine oolitic aragonite as discharged from vessel. Valued at landed cost: $5,319,323 obligation over 32,850 t = $161.94/t (operating model, Site Inputs E).');
  const pBulk = addMineral('Aragonite — Bulk', 'ARG-B', 'Dried & screened, oolitic', 't', 260, 500,
    'Processed bulk aragonite. Current offtake: GEO at 1,500 T/month.');
  const pSack = addMineral('Aragonite — Super Sacks', 'ARG-SS', 'Dried & screened, ~1 t sacks', 't', 280, 200,
    'Bulk product filled into super sacks (LSI filling line, $10/t).');
  const pBag = addMineral('Aragonite — 50 lb Bags', 'ARG-50', 'Retail-grade, 50 lb poly bags', 'bag', 7.5, 2000,
    'Launch SKU for aquarium / landscape / ag channels. 40 bags = 1 short ton. PRICE UNVERIFIED — $7.50/bag equals the operating model\'s $300/t upside case; no quoted bag price exists yet.');
  const pFines = addMineral('Aragonite — Fines', 'ARG-F', 'Screening byproduct', 't', 45, 0,
    'Fine fraction from screening — soil amendment market (OMRI application filed).');

  // ---- warehouses -----------------------------------------------------------
  const addWarehouse = (name, location, capacity, notes) =>
    Number(run('INSERT INTO warehouses (name, location, capacity, notes) VALUES (?, ?, ?, ?)', name, location, capacity, N(notes)).lastInsertRowid);
  const whPad = addWarehouse('Port of Stockton — Pad', 'Concrete pad & laydown, Port of Stockton, CA', 20000, 'Leased from LSI (Transhold)');
  const whPlant = addWarehouse('Stockton Plant Warehouse', 'Leased warehouse — dryer & screening line', 6000, null);
  const whBagged = addWarehouse('Bagged Goods Store', 'Finished super sacks and 50 lb bags', 2500, null);

  // ---- sites ----------------------------------------------------------------
  const addSite = (name, code, location, status, manager, notes) =>
    Number(run('INSERT INTO mine_sites (name, code, location, status, manager_name, notes) VALUES (?, ?, ?, ?, ?, ?)', name, N(code), location, status, N(manager), N(notes)).lastInsertRowid);
  const siteStockton = addSite('Stockton Processing Facility', 'CA-STK-01', 'Port of Stockton, California', 'active', 'Shane',
    'Dryer + portable Powerscreen line. Current ~1,500 t/mo; target 3,000 t/mo.');
  addSite('Ocean Source — Marine Aragonite', null, 'Offshore dredge source (cargo by bulk vessel)', 'active', null,
    'Raw material source. Landed obligation $5,319,323 (FOB $3,077,040 + ocean freight $2,242,283) over ~32,850 t; $150,000 paid to date. Paid down monthly.');
  addSite('Site 2 — U.S. Expansion (planned)', null, 'To be selected — transferable site model', 'paused', null,
    'Second processing & sales site replicating the Stockton model. Use the admin "New site" action to open it — that creates the site code, plan tables and budgets in one step.');

  // ---- customers ------------------------------------------------------------
  const addCustomer = (name, contact, email, phone, country, notes) =>
    Number(
      run(
        'INSERT INTO customers (name, contact_name, email, phone, country, notes) VALUES (?, ?, ?, ?, ?, ?)',
        name, N(contact), N(email), N(phone), N(country), N(notes)
      ).lastInsertRowid
    );
  const cGeo = addCustomer('GEO', null, null, null, 'USA', 'Bulk offtake partner — 1,500 T/month, $260/t (was $240/t in April).');
  const cAqua = addCustomer('Pacific Aquascape Distribution', 'Dana Whitfield', 'orders@pacificaquascape.example', '+1 510 555 0142', 'USA — CA',
    'Aquarium & reef substrate distributor — 50 lb bag pilot customer.');
  const cOrganics = addCustomer('Golden State Organics', 'Ray Calloway', 'buying@gsorganics.example', '+1 209 555 0187', 'USA — CA',
    'Soil amendment blender — waiting on OMRI listing.');
  const cWater = addCustomer('ClearFlow Water Treatment', 'Priya Raman', 'supply@clearflow.example', '+1 916 555 0173', 'USA — CA',
    'Water treatment media — super sack buyer.');
  const cWesternLead = addCustomer('Western Landscape Supply', 'Tom Berg', 'purchasing@westernls.example', '+1 415 555 0129', 'USA — CA',
    'Landscape/hardscape yards — prospective 50 lb bag channel.');
  // Leads: where each came from, who owns it, what happens next.
  const lead = (customerId, fields) => run(
    `INSERT INTO lead_details (customer_id, source, segment, owner_id, ask, website, next_step, next_step_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    customerId, fields.source, N(fields.segment), N(fields.owner_id), N(fields.ask), N(fields.website), N(fields.next_step), N(fields.next_step_at)
  );
  const activity = (customerId, kind, summary, ago, by) => run(
    'INSERT INTO customer_activities (customer_id, kind, summary, happened_at, created_by) VALUES (?, ?, ?, ?, ?)',
    customerId, kind, summary, daysAgo(ago), N(by)
  );
  lead(cWesternLead, { source: 'website', segment: 'Landscape / hardscape', owner_id: uAndrew.id, website: 'westernls.example',
    ask: 'Pricing on 50 lb bags by the pallet for six yards in the Bay Area', next_step: 'Send pallet pricing and the bag TDS', next_step_at: daysAgo(-2) });
  activity(cWesternLead, 'form', 'Tom Berg <purchasing@westernls.example>, +1 415 555 0129\nSegment: Landscape / hardscape\nWe run six landscape supply yards and are looking at aragonite for water-feature and reef-safe hardscape lines. Pallet pricing on 50 lb bags?', 12, null);
  activity(cWesternLead, 'call', 'Spoke with Tom — six yards, wants a pallet to trial at two of them first. Sending pricing.', 9, uAndrew.id);
  lead(cOrganics, { source: 'trade_show', segment: 'Ag & poultry', owner_id: uAndrew.id,
    ask: 'Soil amendment blend once OMRI listing is through', next_step: 'Check OMRI status and call Ray', next_step_at: daysAgo(1) });
  activity(cOrganics, 'meeting', 'Met Ray at the organic growers expo — interested once the fines are OMRI listed.', 40, uAndrew.id);
  lead(cWater, { source: 'referral', segment: 'Water treatment', owner_id: uShane.id, ask: 'Super sacks for filtration media' });
  lead(cAqua, { source: 'outreach', segment: 'Aquaculture / reef', owner_id: uAndrew.id, ask: '50 lb bags for reef substrate' });

  // ---- equipment ------------------------------------------------------------
  const addEquipment = (name, type, plate, siteId, status, notes) =>
    Number(
      run(
        'INSERT INTO equipment (name, type, plate_or_serial, site_id, status, notes) VALUES (?, ?, ?, ?, ?, ?)',
        name, type, N(plate), N(siteId), status, N(notes)
      ).lastInsertRowid
    );
  const eqDryer = addEquipment('Rotary Dryer', 'dryer', 'DRY-01', siteStockton, 'operational',
    'Natural gas fired (Pacific States). Purchased — 3 payments of $9,178.50.');
  const eqScreen = addEquipment('Portable Powerscreen', 'screen', 'PS-01', siteStockton, 'operational',
    '36-month lease-to-own — $18,530/mo incl. tax.');
  const eqLoader = addEquipment('Wheel Loader', 'loader', 'LDR-01', siteStockton, 'operational',
    'Zaxis Finance lease — $5,568.69/mo, 36 months.');
  addEquipment('Conveyor #1 (LSI rental)', 'conveyor', null, siteStockton, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Conveyor #2 (LSI rental)', 'conveyor', null, siteStockton, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Bobcat Skid Steer (LSI rental)', 'skid-steer', null, siteStockton, 'operational', 'Part of $6,000/mo LSI rental.');
  const eqGen = addEquipment('Generator (LSI rental)', 'generator', null, siteStockton, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Hopper-Auger', 'other', null, siteStockton, 'operational', 'American River — purchased.');
  addEquipment('2× New Conveyors (on order)', 'conveyor', null, siteStockton, 'out_of_service',
    'On order from PA supplier — $18,000 + ~$7,000 freight. Replaces LSI rental.');
  addEquipment('Automated Bagging System (planned)', 'bagging', null, siteStockton, 'out_of_service',
    'Planned purchase — super sack + 50 lb line for the 3,000 t/mo model.');
  addEquipment('Bag House (planned)', 'other', null, siteStockton, 'out_of_service', 'Planned purchase — dust control.');

  const addMaintenance = (equipmentId, date, description, cost, performedBy) =>
    run(
      'INSERT INTO maintenance_logs (equipment_id, date, description, cost, performed_by) VALUES (?, ?, ?, ?, ?)',
      equipmentId, date, description, cost, performedBy
    );
  addMaintenance(eqDryer, daysAgo(65), 'Dryer maintenance & hopper work', 7844, 'Big Dawg Diesel');
  addMaintenance(eqScreen, daysAgo(50), 'Screen media replacement', 850, 'LSI field crew');
  addMaintenance(eqLoader, daysAgo(104), '500h service', 1200, 'Zaxis service');
  addMaintenance(eqGen, daysAgo(22), 'Oil & filter change', 310, 'Site crew');

  // ---- cargo discharges (raw aragonite onto the pad) ------------------------
  svc.createMovement({
    mineral_id: pRaw, warehouse_id: whPad, type: 'in', quantity: 7500, date: daysAgo(140),
    reference: 'Cargo 1 — vessel discharge (SSA stevedore)', notes: 'FOB + ocean freight paid down monthly',
  }, uShane.id);
  svc.createMovement({
    mineral_id: pRaw, warehouse_id: whPad, type: 'in', quantity: 7800, date: daysAgo(75),
    reference: 'Cargo 2 — vessel discharge (SSA stevedore)',
  }, uShane.id);
  svc.createMovement({
    mineral_id: pRaw, warehouse_id: whPad, type: 'adjust', quantity: -35, date: daysAgo(70),
    reference: 'Survey re-measure', notes: 'Post-discharge draft survey correction',
  }, uShane.id);

  // ---- processing history (~20 weeks): raw out of pad -> dried bulk in plant --
  // Steady ~1,500 t/mo, ramping toward the 3,000 t/mo target in recent weeks.
  const weeklyBulk = [];
  for (let week = 19; week >= 4; week--) weeklyBulk.push({ week, qty: 340 + (week % 4) * 15 });
  weeklyBulk.push({ week: 3, qty: 500 }, { week: 2, qty: 560 }, { week: 1, qty: 640 }, { week: 0, qty: 700 });
  for (const { week, qty } of weeklyBulk) {
    const date = daysAgo(2 + week * 7);
    svc.createMovement({
      mineral_id: pRaw, warehouse_id: whPad, type: 'out', quantity: Math.round(qty * 1.06), date,
      reference: 'To dryer', notes: '~6% moisture loss through drying',
    }, uShane.id);
    svc.createProduction({
      site_id: siteStockton, mineral_id: pBulk, warehouse_id: whPlant, date, quantity: qty,
      grade_note: 'Dried & screened', notes: null,
    }, uShane.id);
  }

  // ---- super sack runs (last ~11 weeks) --------------------------------------
  for (let week = 10; week >= 0; week--) {
    const date = daysAgo(4 + week * 7);
    const qty = 130 + (week % 3) * 10;
    svc.createMovement({
      mineral_id: pBulk, warehouse_id: whPlant, type: 'out', quantity: qty, date,
      reference: 'To super sack filling (LSI)',
    }, uShane.id);
    svc.createProduction({
      site_id: siteStockton, mineral_id: pSack, warehouse_id: whBagged, date, quantity: qty,
      grade_note: 'Super sacked', notes: 'LSI filling — $10/t',
    }, uShane.id);
  }

  // ---- 50 lb bag pilot runs ---------------------------------------------------
  for (const [ago, bags] of [[14, 800], [6, 700]]) {
    const date = daysAgo(ago);
    svc.createMovement({
      mineral_id: pBulk, warehouse_id: whPlant, type: 'out', quantity: Math.round(bags * 0.0227), date,
      reference: 'To 50 lb bagging pilot',
    }, uShane.id);
    svc.createProduction({
      site_id: siteStockton, mineral_id: pBag, warehouse_id: whBagged, date, quantity: bags,
      grade_note: 'Manual bagging pilot', notes: 'Automated line pending approval',
    }, uShane.id);
  }

  // ---- fines ------------------------------------------------------------------
  for (let i = 9; i >= 0; i--) {
    svc.createProduction({
      site_id: siteStockton, mineral_id: pFines, warehouse_id: whPlant, date: daysAgo(5 + i * 14), quantity: 25,
      grade_note: 'Screening byproduct',
    }, uShane.id);
  }

  // ---- GEO offtake orders (1,500 T/month) -------------------------------------
  const confirm = (orderId) => run(`UPDATE orders SET status = 'confirmed' WHERE id = ?`, orderId);
  const geoMonths = [
    { orderAgo: 135, fulfillAgo: 115, price: 240, payment: 'prepaid' },
    { orderAgo: 105, fulfillAgo: 85, price: 260, payment: 'paid' },
    { orderAgo: 75, fulfillAgo: 55, price: 260, payment: 'paid' },
    { orderAgo: 45, fulfillAgo: 25, price: 260, payment: 'partial' },
  ];
  for (const g of geoMonths) {
    const oid = svc.createOrder({
      customer_id: cGeo, warehouse_id: whPlant, order_date: daysAgo(g.orderAgo),
      notes: 'Monthly bulk offtake', items: [{ mineral_id: pBulk, quantity: 1500, unit_price: g.price }],
    }, uNick.id);
    confirm(oid);
    svc.fulfillOrder(oid, uShane.id, daysAgo(g.fulfillAgo));
    const dueDays = g.payment === 'partial' ? 20 : 30; // the partial one is already past due
    const inv = svc.createInvoiceFromOrder(oid, { issue_date: daysAgo(g.fulfillAgo), due_date: daysAgo(g.fulfillAgo - dueDays) }, uNick.id);
    if (g.payment === 'prepaid') {
      svc.addPayment(inv, { date: daysAgo(g.orderAgo), amount: 1500 * g.price, method: 'bank_transfer', reference: 'GEO prepayment' });
    } else if (g.payment === 'paid') {
      svc.addPayment(inv, { date: daysAgo(g.fulfillAgo - 12), amount: 1500 * g.price, method: 'bank_transfer', reference: 'GEO settlement' });
    } else {
      svc.addPayment(inv, { date: daysAgo(g.fulfillAgo - 15), amount: 200000, method: 'bank_transfer', reference: 'GEO partial' });
    }
    const ship = svc.createShipment({
      order_id: oid, destination: 'GEO — bulk loadout', carrier: 'LSI (Transhold) Trucking — $155/hr',
      scheduled_date: daysAgo(g.fulfillAgo), tonnage: 1500,
    }, uShane.id);
    svc.setShipmentStatus(ship, 'in_transit', daysAgo(g.fulfillAgo));
    svc.setShipmentStatus(ship, 'delivered', daysAgo(g.fulfillAgo - 1));
  }

  // Current month GEO order — confirmed, awaiting fulfillment.
  const oGeoNow = svc.createOrder({
    customer_id: cGeo, warehouse_id: whPlant, order_date: daysAgo(8),
    notes: 'Monthly bulk offtake', items: [{ mineral_id: pBulk, quantity: 1500, unit_price: 260 }],
  }, uNick.id);
  confirm(oGeoNow);
  svc.createShipment({
    order_id: oGeoNow, destination: 'GEO — bulk loadout', carrier: 'LSI (Transhold) Trucking — $155/hr',
    scheduled_date: daysAhead(5), tonnage: 1500,
  }, uShane.id);

  // ---- pilot & prospect orders ------------------------------------------------
  const oAqua = svc.createOrder({
    customer_id: cAqua, warehouse_id: whBagged, order_date: daysAgo(6),
    notes: '50 lb bag pilot order + super sack sample',
    items: [
      { mineral_id: pBag, quantity: 300, unit_price: 9.5 },
      { mineral_id: pSack, quantity: 20, unit_price: 280 },
    ],
  }, uNick.id);
  confirm(oAqua);
  svc.fulfillOrder(oAqua, uShane.id, daysAgo(4));
  svc.createInvoiceFromOrder(oAqua, { issue_date: daysAgo(4), due_date: daysAhead(26) }, uNick.id);
  const shipAqua = svc.createShipment({
    order_id: oAqua, destination: 'Pacific Aquascape DC — Oakland, CA', carrier: 'LSI (Transhold) Trucking',
    scheduled_date: daysAgo(3), tonnage: 27,
  }, uShane.id);
  svc.setShipmentStatus(shipAqua, 'in_transit', daysAgo(3));
  svc.setShipmentStatus(shipAqua, 'delivered', daysAgo(3));

  svc.createOrder({
    customer_id: cOrganics, warehouse_id: whPlant, order_date: daysAgo(2),
    notes: 'Fines trial — pending OMRI listing', items: [{ mineral_id: pFines, quantity: 40, unit_price: 45 }],
  }, uNick.id);

  const oWater = svc.createOrder({
    customer_id: cWater, warehouse_id: whBagged, order_date: daysAgo(3),
    items: [{ mineral_id: pSack, quantity: 60, unit_price: 280 }],
  }, uNick.id);
  confirm(oWater);

  // ---- monthly budgets (policy §7) -------------------------------------------
  seedBudgets('CA-STK-01', [0, -1, -2]);

  // ---- expenses (mirroring the July actual payment schedule) ------------------
  const expense = (submitter, ago, vendor, category, amount, purpose, receipt, approvers = [], reject = null, opts = {}) => {
    const id = svc.createExpense(
      {
        date: daysAgo(ago), vendor, category, amount, is_capital: opts.capital === true,
        purpose, site_code: 'CA-STK-01', receipt_ref: receipt,
      },
      submitter.id
    );
    // Spend is logged, not queued, so `approvers` is kept only to read the
    // demo the way the payment schedules were written. A rejected entry is
    // one somebody sent back, with the reason on its record.
    void approvers;
    if (reject) {
      run(`UPDATE expenses SET status = 'rejected' WHERE id = ?`, id);
      run(
        'INSERT INTO expense_approvals (expense_id, approver_id, decision, comment, override, escalated) VALUES (?, ?, ?, ?, 0, 0)',
        id, reject.by.id, 'rejected', reject.comment
      );
    }
    if (opts.paid) svc.setExpensePaid(id, daysAgo(opts.paidAgo ?? ago));
    return id;
  };
  const EXEC3 = [uDonald, uAmit, uNick];
  const PAID = { paid: true };

  // Approved & paid — this month's recurring operating run-rate (these mirror
  // schedule payments, so their dates are payment dates). Rentals/leases stay
  // on the amount tiers; only purchases are flagged capital.
  expense(uShane, 19, 'SSA Stevedore', 'FOB & Freight', 109000, 'Cargo offload — partial payment per discharge schedule', 'SSA-0819', EXEC3, null, PAID);
  expense(uShane, 19, 'Cargo Supplier', 'FOB & Freight', 110000, 'FOB cargo cost — monthly paydown of $3,077,040 total', 'FOB-0819', EXEC3, null, PAID);
  expense(uShane, 23, 'LSI (Transhold)', 'Other Operating', 22215.6, 'Concrete pad & warehouse lease — monthly', 'LSI-LEASE-08', EXEC3, null, PAID);
  expense(uShane, 23, 'Working People', 'Other Operating', 13000, 'Porters & engineer — monthly labor', 'WP-08', EXEC3, null, PAID);
  expense(uShane, 21, 'Powerscreen', 'Equipment', 18530, 'Portable Powerscreen rental incl. tax — month 5 of 36-month lease-to-own supporting 3,000 t/mo model', 'PS-08', EXEC3, null, PAID);
  expense(uShane, 21, 'Zaxis Finance', 'Equipment', 5568.69, 'Wheel loader lease — month 5 of 36-month term, core processing equipment for operating model', 'ZX-08', [uNick, uDonald], null, PAID);
  expense(uShane, 20, 'LSI (Transhold)', 'Equipment', 6000, 'Rental of two conveyors, Bobcat and generator — monthly, to be replaced by owned conveyors on order', 'LSI-RENT-08', [uNick, uDonald], null, PAID);
  expense(uAndrew, 16, 'Pacific States Natural Gas', 'Processing Supplies', 3321.27, 'Natural gas for the dryer — monthly', 'PSNG-08', [uShane, uNick], null, PAID);
  expense(uAndrew, 16, 'LSI (Transhold)', 'Processing Supplies', 3505.85, 'Diesel — loader, screen & generator', 'LSI-FUEL-08', [uShane, uNick], null, PAID);
  expense(uShane, 12, 'LSI (Transhold)', 'Processing Supplies', 5760, 'Super sack filling — $10/t × 576 t', 'LSI-SS-08', [uNick, uDonald], null, PAID);
  expense(uAndrew, 15, 'DP Engineering', 'Processing Supplies', 800, 'Material lab — glass-grade samples', 'DPE-08', [uShane], null, PAID);
  expense(uShane, 23, 'Insurer', 'Other Operating', 1949, 'Monthly insurance installment ($60,000 annual)', 'INS-08', [uNick], null, PAID);
  expense(uShane, 22, 'Office & IT vendors', 'Other Operating', 3700, 'Office, computer & software systems — monthly', 'OFF-08', [uNick, uDonald], null, PAID);
  expense(uNick, 17, 'Cargo Insurer', 'Other Operating', 5300, 'Cargo insurance premium — quarterly ($1,767/mo accrual)', 'CINS-Q3', [uDonald, uAmit], null, PAID);
  expense(uNick, 23, 'Shane', 'Other Operating', 10000, 'Site lead compensation — in lieu of BRS processing fee', 'SH-08', [uDonald, uAmit], null, PAID);
  expense(uAndrew, 18, 'Andrew', 'Marketing', 312.25, 'Sample shipping & collateral', 'AND-08', [], null, PAID); // auto-approved (<$500)

  // Prior-month history
  expense(uShane, 48, 'Pacific States Natural Gas', 'Processing Supplies', 3783.37, 'Natural gas for the dryer — monthly', 'PSNG-07', [uNick, uDonald], null, PAID);
  expense(uShane, 52, 'LSI (Transhold)', 'Other Operating', 22215.6, 'Concrete pad & warehouse lease — monthly', 'LSI-LEASE-07', EXEC3, null, PAID);
  expense(uAndrew, 35, 'OMRI', 'Marketing', 1480, 'OMRI application fee — organic listing for fines', 'OMRI-01', [uShane], null, PAID);

  // Pending — the live approval queue. The bagging deposit is a capital
  // purchase: executive tier regardless of amount (policy §4, v1.1).
  expense(uShane, 2, 'Bagging Systems Inc.', 'Equipment', 25000,
    'Deposit on automated bagging system (super sacks + 50 lb line) — required for retail channel in the 3,000 t/mo model', 'BAG-DEP-1', [], null, { capital: true });
  expense(uAndrew, 3, 'Aquatic Trade Expo', 'Marketing', 2800,
    'Booth at West Coast aquarium trade show — 50 lb bag channel launch', null, []);

  // Rejected — disputed vendor charge (invoice being revised by LSI)
  expense(uShane, 9, 'LSI (Transhold)', 'Other Operating', 9115.2,
    'LSI "other" charges from July invoice', 'LSI-OTH-08', [],
    { by: uNick, comment: 'Disputed — LSI is revising the invoice to remove $7,963.20 and re-itemize each charge. Resubmit against the corrected invoice.' });

  // ---- plan module + Phase 2 buildout intake (drafts for Shane) ---------------
  // The conveyor purchase and its freight moved from the live queue into the
  // intake drafts: they are ordered as part of Phase 2, on Shane's sheet.
  seedStocktonPlan('CA-STK-01', uShane.id);

  // ---- samples program (Andrew) -----------------------------------------------
  // Named contacts for the accounts that came with one on file.
  run(`INSERT INTO contacts (customer_id, name, email, phone)
       SELECT id, contact_name, email, phone FROM customers WHERE contact_name IS NOT NULL`);

  // Glass-grade material is under lab evaluation (DP Engineering) — a
  // specialty grade, so its samples never auto-approve.
  const pGlass = addMineral('Aragonite — Glass Grade (dev)', 'ARG-GL', 'Lab-run batches, low-Fe', 't', 300, 0,
    'Under evaluation with DP Engineering ($800/mo lab work). Specialty grade — samples need manager approval at any size.');
  run('UPDATE minerals SET standard_grade = 0 WHERE id = ?', pGlass);

  // Minimal blank-page PDF standing in for scanned COAs / spec sheets.
  const STUB_PDF = Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
  );
  const addSampleDoc = (sampleId, docType, filename, uploadedBy) =>
    run(
      'INSERT INTO sample_documents (sample_id, doc_type, filename, mime, size, data, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      sampleId, docType, filename, 'application/pdf', STUB_PDF.length, STUB_PDF, uploadedBy
    );
  const backdateSample = (id, fields) => {
    const sets = Object.keys(fields).map((k) => `${k} = ?`).join(', ');
    run(`UPDATE samples SET ${sets} WHERE id = ?`, ...Object.values(fields), id);
  };
  const sample = (creator, over) =>
    svc.createSample({ site_code: 'CA-STK-01', ...over }, creator.id);

  // Shipped 40 days ago and never resolved — stale AND past its follow-up.
  const sAquaBags = sample(uAndrew, {
    customer_id: cAqua, mineral_id: pBag, quantity_lb: 50, segment: 'aquaculture',
    purpose: 'Retail 50 lb bag — shelf presentation and grain size against their current reef substrate',
  });
  backdateSample(sAquaBags, { created_at: `${daysAgo(45)} 09:10:00`, approved_at: daysAgo(45) });
  svc.pullSample(sAquaBags, { warehouse_id: whBagged, lot_no: 'BAG-2026-07-A2', date: daysAgo(43) }, uShane.id);
  addSampleDoc(sAquaBags, 'coa', 'COA-BAG-2026-07-A2.pdf', uShane.id);
  svc.shipSample(sAquaBags, { ship_to: 'Pacific Aquascape DC — Oakland, CA', carrier: 'UPS Ground', tracking_number: '1Z999AA10312881204', date: daysAgo(40) }, uShane.id);
  svc.logSampleFollowup(sAquaBags, {
    date: daysAgo(33), method: 'call', summary: 'Bags arrived; store-set trial planned in two Oakland locations.',
    next_followup_at: daysAgo(26),
  }, uAndrew.id);

  // Shipped last week; trial running; next follow-up lands this week.
  const sWaterSacks = sample(uAndrew, {
    customer_id: cWater, mineral_id: pSack, quantity_lb: 50, segment: 'water_treatment',
    purpose: 'Remineralization media — dissolution rate in their pilot vessel',
  });
  backdateSample(sWaterSacks, { created_at: `${daysAgo(13)} 11:05:00`, approved_at: daysAgo(13) });
  svc.pullSample(sWaterSacks, { warehouse_id: whBagged, lot_no: 'SS-2026-08-11', date: daysAgo(12) }, uShane.id);
  addSampleDoc(sWaterSacks, 'coa', 'COA-SS-2026-08-11.pdf', uShane.id);
  addSampleDoc(sWaterSacks, 'spec_sheet', 'AragoCor-media-spec-v2.pdf', uAndrew.id);
  svc.shipSample(sWaterSacks, { ship_to: 'ClearFlow pilot plant — Sacramento, CA', carrier: 'LSI (Transhold) Trucking', tracking_number: 'LSI-8841', date: daysAgo(10) }, uShane.id);
  svc.logSampleFollowup(sWaterSacks, {
    date: daysAgo(3), method: 'email', summary: 'Media loaded into the pilot vessel; first dissolution readings Friday.',
    next_followup_at: daysAhead(2),
  }, uAndrew.id);

  // Over the 50 lb line and sitting in the approval queue past 48 h — overdue.
  const cWestern = get(`SELECT id FROM customers WHERE name = 'Western Landscape Supply'`).id;
  const sWesternBags = sample(uAndrew, {
    customer_id: cWestern, mineral_id: pBag, quantity_lb: 200, segment: 'other',
    purpose: 'Yard display pallet — four stores want to trial the 50 lb bag at retail',
  });
  backdateSample(sWesternBags, { created_at: `${daysAgo(3)} 08:30:00` });

  // Auto-approved 8 days ago and never pulled — overdue at the pull step.
  const sOrganicsFines = sample(uAndrew, {
    customer_id: cOrganics, mineral_id: pFines, quantity_lb: 40, segment: 'ag_poultry',
    purpose: 'Soil-amendment blend trial ahead of the OMRI listing',
  });
  backdateSample(sOrganicsFines, { created_at: `${daysAgo(8)} 14:20:00`, approved_at: daysAgo(8) });

  // Approved and pulled yesterday, COA already on file — ready to ship.
  const sGeoBulk = sample(uAndrew, {
    customer_id: cGeo, mineral_id: pBulk, quantity_lb: 500, segment: 'other',
    purpose: 'Screened-bulk check ahead of a possible second monthly offtake slot',
  });
  backdateSample(sGeoBulk, { created_at: `${daysAgo(2)} 10:45:00` });
  svc.decideSample(sGeoBulk, uNick, 'approved');
  backdateSample(sGeoBulk, { approved_at: daysAgo(1) });
  svc.pullSample(sGeoBulk, { warehouse_id: whPlant, lot_no: 'STK-2026-08-B4', date: daysAgo(1) }, uShane.id);
  addSampleDoc(sGeoBulk, 'coa', 'COA-STK-2026-08-B4.pdf', uShane.id);

  // The success story: sampled, followed up, converted into the Aqua order.
  const sAquaBulk = sample(uAndrew, {
    customer_id: cAqua, mineral_id: pBulk, quantity_lb: 30, segment: 'aquaculture',
    purpose: 'Bulk grade check before their first mixed order',
  });
  backdateSample(sAquaBulk, { created_at: `${daysAgo(27)} 09:00:00`, approved_at: daysAgo(27) });
  svc.pullSample(sAquaBulk, { warehouse_id: whPlant, lot_no: 'STK-2026-07-B9', date: daysAgo(25) }, uShane.id);
  addSampleDoc(sAquaBulk, 'coa', 'COA-STK-2026-07-B9.pdf', uShane.id);
  svc.shipSample(sAquaBulk, { ship_to: 'Pacific Aquascape DC — Oakland, CA', carrier: 'UPS Ground', tracking_number: '1Z999AA10298467113', date: daysAgo(22) }, uShane.id);
  svc.logSampleFollowup(sAquaBulk, {
    date: daysAgo(15), method: 'call', summary: 'Sample cleared their incoming QC; order sizing discussed.',
    next_followup_at: daysAgo(8),
  }, uAndrew.id);
  svc.closeSample(sAquaBulk, {
    outcome: 'trial_order', order_id: oAqua, date: daysAgo(5),
    outcome_notes: '300-bag pilot plus 20 super sacks — the first mixed order.',
  }, uAndrew.id);

  // Specialty glass grade for a new prospect — created inline with the
  // request, waiting on a manager regardless of its 10 lb size.
  const sGlass = sample(uAndrew, {
    mineral_id: pGlass, quantity_lb: 10, segment: 'filler',
    purpose: 'Glass-batch lab trial — low-Fe spec against DP Engineering results',
    new_account: { name: 'Summit Glass & Optics', email: 'materials@summitglass.example', country: 'USA — NV' },
    new_contact: { name: 'Elena Vasquez', title: 'Materials Lab Lead' },
  });
  backdateSample(sGlass, { created_at: `${daysAgo(1)} 15:40:00` });

  // Too big for the program — rejected with the reason on record.
  const sWaterBulk = sample(uAndrew, {
    customer_id: cWater, mineral_id: pBulk, quantity_lb: 2000, segment: 'water_treatment',
    purpose: 'Full-vessel media load for their second treatment train',
  });
  backdateSample(sWaterBulk, { created_at: `${daysAgo(6)} 12:00:00` });
  svc.decideSample(sWaterBulk, uNick, 'rejected',
    'A full-vessel load is a sales order, not a sample — the program caps at drum quantities. Quote it through Orders.');

  // Accounts with confirmed/fulfilled orders are customers already — sampling
  // never downgrades them (Aquascape reached 'customer' via its trial order).
  run(`UPDATE customers SET pipeline_stage = 'customer' WHERE id IN (?, ?, ?)`, cGeo, cAqua, cWater);

  return true;
}

// Go-live seed: only what is documented in the source materials (payment
// schedules + operating model). Real accounts and the master-data registry;
// NO stock, transactions, or history — opening balances must be entered from
// a physical count, and operational records accrue from real use.
function seedRealMasterData() {
  const addUser = (username, password, fullName, role) =>
    Number(
      run(
        'INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)',
        username, hashPassword(password), fullName, role
      ).lastInsertRowid
    );
  // Temporary passwords — the deploy pipeline replaces every hash with a
  // per-account random password immediately after import.
  addUser('admin', 'admin123', 'System Administrator', 'admin');
  addUser('donald', 'donald123', 'Donald', 'admin');
  addUser('amit', 'amit123', 'Amit', 'admin');
  addUser('shane', 'shane123', 'Shane', 'manager');
  addUser('nick', 'nick123', 'Nick', 'manager');
  addUser('andrew', 'andrew123', 'Andrew', 'staff');

  const addMineral = (name, code, grade, unit, price, minStock, description) =>
    run(
      'INSERT INTO minerals (name, code, grade, unit, price_per_unit, min_stock, description) VALUES (?, ?, ?, ?, ?, ?, ?)',
      name, code, grade, unit, price, minStock, description
    );
  addMineral('Aragonite — Raw Cargo', 'ARG-RAW', 'As-discharged, moist', 't', 161.94, 0,
    'Marine oolitic aragonite as discharged. Valued at landed cost: $5,319,323 obligation over ~32,850 t = $161.94/t (operating model, Site Inputs E).');
  addMineral('Aragonite — Bulk', 'ARG-B', 'Dried & screened, oolitic', 't', 260, 0,
    'Processed bulk aragonite. $260/t is the evidenced GEO price (INV 2026005/06; April was $240/t).');
  addMineral('Aragonite — Super Sacks', 'ARG-SS', 'Dried & screened, ~1 t sacks', 't', 270, 0,
    'Cost-basis estimate only: bulk $260 + $10/t LSI filling. NO evidenced sack sales price — confirm before quoting.');
  addMineral('Aragonite — 50 lb Bags', 'ARG-50', 'Retail-grade, 50 lb poly bags', 'bag', 7.5, 0,
    'PRICE UNVERIFIED — $7.50/bag equals the operating model\'s $300/t upside case; no quoted bag price exists yet. 40 bags = 1 short ton.');
  addMineral('Aragonite — Fines', 'ARG-F', 'Screening byproduct', 't', 45, 0,
    'Estimate — no evidenced fines price. Soil amendment market; OMRI application filed (fee paid April).');

  run('INSERT INTO warehouses (name, location, capacity, notes) VALUES (?, ?, ?, ?)',
    'Port of Stockton — Pad', 'Concrete pad & laydown, Port of Stockton, CA', 20000, 'Leased from LSI (Transhold), $22,215.60/mo with warehouse. Capacity is a planning estimate.');
  run('INSERT INTO warehouses (name, location, capacity, notes) VALUES (?, ?, ?, ?)',
    'Stockton Plant Warehouse', 'Leased warehouse — dryer & screening line', 6000, 'Capacity is a planning estimate.');
  run('INSERT INTO warehouses (name, location, capacity, notes) VALUES (?, ?, ?, ?)',
    'Bagged Goods Store', 'Finished super sacks and 50 lb bags', 2500, 'Capacity is a planning estimate.');

  const addSite = (name, code, location, status, manager, notes) =>
    run('INSERT INTO mine_sites (name, code, location, status, manager_name, notes) VALUES (?, ?, ?, ?, ?, ?)', name, N(code), location, status, N(manager), N(notes));
  addSite('Stockton Processing Facility', 'CA-STK-01', 'Port of Stockton, California', 'active', 'Shane',
    'Dryer + portable Powerscreen line. Current ~1,500 t/mo; target 3,000 t/mo.');
  addSite('Ocean Source — Marine Aragonite', null, 'Offshore dredge source (cargo by bulk vessel)', 'active', null,
    'Raw material source. Landed obligation $5,319,323 (FOB $3,077,040 + ocean freight $2,242,283) over ~32,850 t; $150,000 paid to date. Paid down monthly.');
  addSite('Site 2 — U.S. Expansion (planned)', null, 'To be selected — transferable site model', 'paused', null,
    'Second processing & sales site replicating the Stockton model. Use the admin "New site" action to open it — that creates the site code, plan tables and budgets in one step.');

  run(`INSERT INTO customers (name, country, notes, pipeline_stage) VALUES (?, ?, ?, 'customer')`,
    'GEO', 'USA',
    'Bulk offtake partner — 1,500 T/month at $260/t ($240/t in April). Currently 100% of revenue; concentration risk tracked in the operating model.');

  const stockton = get(`SELECT id FROM mine_sites WHERE name = 'Stockton Processing Facility'`).id;
  const addEquipment = (name, type, plate, status, notes) =>
    run('INSERT INTO equipment (name, type, plate_or_serial, site_id, status, notes) VALUES (?, ?, ?, ?, ?, ?)',
      name, type, N(plate), stockton, status, N(notes));
  addEquipment('Rotary Dryer', 'dryer', 'DRY-01', 'operational',
    'Natural gas fired (Pacific States). Payment count conflict in sources: "one payment to go" vs 3 × $9,178.50 — resolve with vendor amortization schedule.');
  addEquipment('Portable Powerscreen', 'screen', 'PS-01', 'operational', '36-month lease-to-own — $18,530/mo incl. tax.');
  addEquipment('Wheel Loader', 'loader', 'LDR-01', 'operational', 'Zaxis Finance lease — $5,568.69/mo, 36 months.');
  addEquipment('Conveyor #1 (LSI rental)', 'conveyor', null, 'operational', 'Part of $6,000/mo LSI rental — to be replaced by owned conveyors on order.');
  addEquipment('Conveyor #2 (LSI rental)', 'conveyor', null, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Bobcat Skid Steer (LSI rental)', 'skid-steer', null, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Generator (LSI rental)', 'generator', null, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Hopper-Auger', 'other', null, 'operational', 'American River — purchased (balance settled May).');
  addEquipment('2× New Conveyors (on order)', 'conveyor', null, 'out_of_service',
    'On order from PA supplier — $18,000 + ~$7,000 freight. Pending expense approval; replaces LSI rental.');
  addEquipment('Automated Bagging System (planned)', 'bagging', null, 'out_of_service',
    'No quote yet. Determines packaged output capacity for the 3,000 t/mo model.');
  addEquipment('Bag House (planned)', 'other', null, 'out_of_service', 'No quote yet. Dust control required at higher throughput.');

  // Budgets forward from the current month (operating model / policy sheet),
  // then the plan tables and the Phase 2 intake drafts (owned by Shane).
  seedBudgets('CA-STK-01', [0, 1, 2]);
  const shane = get(`SELECT id FROM users WHERE username = 'shane'`);
  seedStocktonPlan('CA-STK-01', shane.id);
}

// SEED_MODE selects the fresh-database seed: 'demo' (default), 'clean'
// (admin account only; SEED_DEMO=0 is a back-compat alias) or 'real'
// (go-live master data, no transactions).
function maybeSeed() {
  const hasUsers = get('SELECT COUNT(*) AS c FROM users').c > 0;
  if (hasUsers) return null;
  const mode = process.env.SEED_MODE || (process.env.SEED_DEMO === '0' ? 'clean' : 'demo');
  if (mode === 'clean') {
    const crypto = require('node:crypto');
    const generated = process.env.ADMIN_PASSWORD ? null : crypto.randomBytes(6).toString('hex');
    run(
      'INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)',
      'admin', hashPassword(process.env.ADMIN_PASSWORD || generated), 'System Administrator', 'admin'
    );
    return { mode: 'clean', generatedPassword: generated };
  }
  if (mode === 'real') {
    seedRealMasterData();
    return { mode: 'real' };
  }
  seedDemoData();
  return { mode: 'demo' };
}

module.exports = { maybeSeed };
