export const incomeStatuses = ['ยังไม่ได้รับเงิน','ยังไม่ครบ','ครบแล้ว'];

export function fiscalParts(label) {
  const match = String(label).trim().match(/^(25\d{2}|\d{2})(?:\.0+)?(?:\s+(.*))?$/u);
  return { fiscal_year: match ? (match[1].length===2 ? 2500 : 0) + Number(match[1]) : null,
    budget_source: match?.[2] || '' };
}

// Parse decimal notation as digits; never round an input through IEEE floating point.
export function incomeCents(input) {
  const text=String(input).trim();
  const match=/^\+?(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match || text.length>100) throw Error('ยอดเงินไม่ถูกต้อง');
  const digits=match[1]+(match[2] || '');
  const shift=2+Number(match[3] || 0)-(match[2]?.length || 0);
  if (!Number.isSafeInteger(shift) || Math.abs(shift)>100) throw Error('ยอดเงินอยู่นอกช่วง');
  let n=BigInt(digits);
  if (shift>=0) n*=10n**BigInt(shift);
  else {
    const divisor=10n**BigInt(-shift);
    if (n%divisor!==0n) throw Error('ยอดเงินมีเศษต่ำกว่าสตางค์');
    n/=divisor;
  }
  if(n>=100000000000000n) throw Error('ยอดเงินอยู่นอกช่วง');
  return n;
}
export function decimalBaht(cents) {
  const sign=cents<0n?'-':'', n=cents<0n?-cents:cents;
  return sign+String(n/100n)+'.'+String(n%100n).padStart(2,'0');
}
export function paymentStatus(total, received) {
  if (total!=null && received>=total && (total>0n || received>0n)) return incomeStatuses[2];
  return received>0n ? incomeStatuses[1] : incomeStatuses[0];
}
