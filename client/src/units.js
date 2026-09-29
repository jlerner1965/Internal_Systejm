// The unit the business sells bulk product by: the metric ton today, or the
// short ton (2,000 lb), chosen on Settings → Brand ("We sell by the"). Every
// page that turns pounds into the product's unit, or names it, reads it from
// the brand record, which carries the label, the name, the pounds per ton and
// the note the documents print. Until the brand has loaded the metric ton
// applies, which is what every figure meant before the setting existed.
import { useEffect, useState } from 'react';
import { api } from './api.js';

export const METRIC = { sales: 'metric', name: 'metric ton', label: 't', lbPerTon: 2204.62, note: 't = metric ton (2,204.6 lb)' };

/** The unit block of a brand record, or the metric ton when it has none. */
export const unitsOf = (brand) => (brand?.units?.lbPerTon ? brand.units : METRIC);

let cached = null; // one fetch per page load, shared by every page
export const resetSalesUnitCache = () => { cached = null; };

export function useSalesUnit() {
  const [unit, setUnit] = useState(cached || METRIC);
  useEffect(() => {
    if (cached) return undefined;
    let live = true;
    api('/documents/brand')
      .then((b) => { cached = unitsOf(b); if (live) setUnit(cached); })
      .catch(() => { /* the metric ton stands until the brand answers */ });
    return () => { live = false; };
  }, []);
  return unit;
}

/** "0.0227 t" or "2 bags", the way a sample's weight reads in the product's unit. */
export const lbToUnit = (mineralUnit, lb, unit = METRIC) => {
  if (mineralUnit !== 'bag') return `${Math.round((lb / unit.lbPerTon) * 10000) / 10000} ${unit.label}`;
  const bags = Math.round((lb / 50) * 100) / 100;
  return `${bags} ${bags === 1 ? 'bag' : 'bags'}`;
};

/** The quantity in the product's unit, for valuing a sample at its list price. */
export const lbToQty = (mineralUnit, lb, unit = METRIC) => (mineralUnit === 'bag' ? lb / 50 : lb / unit.lbPerTon);
