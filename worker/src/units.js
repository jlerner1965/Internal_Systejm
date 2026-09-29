// The unit AragoCor sells bulk product by, chosen on Settings → Brand ("We
// sell by the"). The metric ton is today's maths; the short ton (2,000 lb) is
// the other choice. Everything that turns pounds into the product's unit, or
// prints the unit on a customer document, reads it through the brand record
// (brand.js gives each version its `units`), never from a constant of its own.
export const UNITS = {
  metric: { sales: 'metric', name: 'metric ton', label: 't', lbPerTon: 2204.62, note: 't = metric ton (2,204.6 lb)' },
  short: { sales: 'short', name: 'short ton', label: 'short ton', lbPerTon: 2000, note: 'short ton = 2,000 lb' },
};

export const unitFor = (key) => UNITS[key === 'short' ? 'short' : 'metric'];
