export const tabs = [
  ['purchase', 'จัดซื้อ', 'quotation-purchase/history'],
  ['costs', 'ค่าใช้จ่ายบริษัท', 'finance/company-costs'],
  ['sales', 'ยอดขายและงานในมือ', 'projects/analysis'],
  ['profit', 'กำไร', 'finance/profit'],
  ['receivable', 'เงินค้างรับ', 'finance/income-register'],
  ['guarantees', 'หนังสือค้ำประกัน', 'finance/guarantees'],
  ['import', 'ของต่างประเทศ', 'purchase/tracking'],
].map(([key, label, right]) => ({ key, label, needs: [right] }));
