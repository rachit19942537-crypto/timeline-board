# ผู้ช่วย ERP

ปุ่มรูปแชทมุมขวาล่างเปิดหลังเข้าสู่ระบบ ผู้ใช้ถามภาษาไทย เปิดเอกสารอ้างอิง และหยุดคำตอบได้ ผู้ช่วยอ่านข้อมูลด้วยบัญชีของผู้ถาม ตัวเลขมาจากเครื่องมืออ่านข้อมูลที่ระบุด้านล่าง

## การเปิดใช้บน ERP Survey Dev

จากรากของสาขา `chatbot` รันการทดสอบและเตรียมแพ็กเกจด้วย PowerShell ขั้นตอนนี้ทำในเครื่อง โดยรวมสูตรเดียวกับหน้าเว็บเข้าไปในฟังก์ชันด้วย

```powershell
node --test erp/chatbot.test.mjs
if ($LASTEXITCODE) { throw 'Chat tests failed' }
node erp/exec-data.test.mjs
if ($LASTEXITCODE) { throw 'Report tests failed' }
npx.cmd --yes deno@2.9.6 check --no-lock supabase/functions/erp-chat/index.ts
if ($LASTEXITCODE) { throw 'Deno check failed' }

$chatStage = Join-Path $env:TEMP ("erp-chat-" + [Guid]::NewGuid().ToString("N"))
$chatFn = Join-Path $chatStage 'supabase/functions/erp-chat'
New-Item -ItemType Directory -Force -Path $chatFn | Out-Null
Copy-Item -LiteralPath 'supabase/config.toml' -Destination (Join-Path $chatStage 'supabase/config.toml')
npx.cmd --yes deno@2.9.6 bundle --no-lock --platform=deno --format=esm --external=npm:@supabase/supabase-js@2.99.2 --output (Join-Path $chatFn 'index.ts') supabase/functions/erp-chat/index.ts
if ($LASTEXITCODE) { throw 'Function bundle failed' }
```

สำหรับ Manager เมื่อพร้อมตรวจบน Dev ให้ใช้ Supabase CLI 3.2 ตามคำสั่งนี้ ระบุโครงการทดสอบโดยตรงและเปิดการตรวจ JWT ตาม `supabase/config.toml`

```powershell
supabase functions deploy erp-chat --use-api --remote=cjmolobfqoyppnveibbf --workdir "$chatStage"
```

ทดสอบกรณียังไม่มีคีย์ก่อน หาก Dev ยังไม่มีคีย์ ให้เปิดหน้าเว็บสาขานี้ผ่าน dev server ลงชื่อเข้าใช้ เปิดแชทแล้วส่งคำถาม ควรเห็น “ยังไม่ได้ตั้งค่า AI” และคำถามเดิมยังอยู่ในช่องพิมพ์

ใน **ERP Survey Dev → Edge Functions → Secrets** ให้ Manager ใส่ `ANTHROPIC_API_KEY` หรือ `OPENAI_API_KEY` ตามผู้ให้บริการที่เลือก ถ้ามีทั้งสองคีย์ระบบเลือก Anthropic ก่อน ค่าเริ่มต้นของโมเดลคือ `claude-sonnet-5-5` สำหรับ Anthropic และ `gpt-4.1-mini` สำหรับ OpenAI เปลี่ยนได้ด้วย `ERP_CHAT_MODEL` ให้ตรงกับโมเดลที่บัญชีผู้ให้บริการใช้งานได้ การตั้งค่าด้วยหน้า Dashboard เก็บค่าคีย์พ้นจากประวัติคำสั่ง ฟังก์ชันใช้ `SUPABASE_URL` และ `SUPABASE_ANON_KEY` ที่แพลตฟอร์มเตรียมไว้ พร้อม JWT ปัจจุบันของผู้ถาม

### ตรวจหลังเปิดใช้

1. เข้า Dev ด้วยบัญชีผู้จัดการ ถาม “เดือนนี้เสนอราคาไปเท่าไร” เทียบกับค่าเต็มเมื่อชี้ยอด “เสนอราคา” บนภาพรวม ตรวจช่วงเวลา นิยาม สตางค์ และลองเปิดเลขที่เอกสารหนึ่งใบ
2. ถาม “ใบสั่งซื้อที่ยังรอรับของมีกี่ใบ” เทียบหน้ารอรับของ และ “ลูกค้าคนไหนค้างชำระมากที่สุด” เทียบหน้ารับชำระ ตรวจว่าใบที่ไม่ระบุวันครบไม่นับเป็นหนี้เกินกำหนด
3. ใช้บัญชีดูอย่างเดียวที่มีเมนูจัดซื้อและซ่อนการเงิน ควรเห็นคำถามแนะนำด้านจัดซื้อ ถามเรื่องยอดลูกหนี้แล้วผู้ช่วยต้องไม่แสดงตัวเลขการเงิน จำนวนเอกสารควรมีเฉพาะเมนูที่เปิดอยู่
4. ถามถึงเลขที่ซ้ำข้ามบริษัท ระบุผู้ออกแล้วตรวจรายการของใบนั้น ถามถึงเลขที่ที่ไม่มีใน Dev และตรวจคำตอบ “ไม่พบข้อมูล”
5. บนมือถือเปิดฟอร์มใบเสนอราคา ปุ่มแชทต้องอยู่เหนือปุ่มบันทึก ตรวจการขึ้นบรรทัดใหม่ด้วย Shift+Enter การหยุดคำตอบ ล้างการสนทนา และกด Esc เพื่อคืนโฟกัส ออกจากระบบแล้วเข้าสู่อีกบัญชีต้องเห็นแชทว่าง
6. ตรวจการจำกัดคำถามและอายุเซสชันผ่านชุดทดสอบด้านบนได้โดยไม่เสียค่าโมเดล การเรียกจากหน้าเว็บที่ไม่ได้ลงชื่อเข้าใช้ต้องถูก gateway ปฏิเสธก่อนส่งคำถามถึงโมเดล

## เครื่องมือและแหล่งข้อมูล

ฟังก์ชันยืนยันตัวตนผ่าน Auth และอ่าน `erp_users.role,active,menu_groups,menu_hidden` ด้วย `auth_user_id` ทุกคำถาม ผู้ดูแลระบบเห็นเครื่องมือทุกกลุ่ม บัญชีอื่นเห็นเครื่องมือตามเมนูที่เปิดไว้ เครื่องมือที่อ่านข้อมูลจากหลายรายการจะเปิดใช้เมื่อบัญชีเห็นทุกรายการที่เกี่ยวข้อง นโยบายสิทธิ์รายแถวยังคงกำหนดว่าบัญชีอ่านข้อมูลใดได้

ส่วนหัวที่ใช้ร่วมกันในตารางด้านล่าง

- **QT** อ่าน `erp_quotations.id,doc_no,doc_date,date_label,title,status,total,customer_id` ชื่อลูกค้าจาก `form_data->>customer` หรือ `erp_customers.name` และ `erp_company.code` กรองด้วย `deleted_at,printed_year,company_id`
- **PO** อ่าน `erp_purchase_orders.id,doc_no,doc_date,expected_date,status,purchase_type,total,currency,exchange_rate,supplier_id` ชื่อผู้ขายจาก `form_data->>vendorName` หรือ `erp_suppliers.name` และ `erp_company.code` กรองด้วย `deleted_at,company_id`
- **INV** อ่าน `erp_invoices.id,doc_no,doc_date,due_date,status,total,paid_amount,customer_id` และ `erp_customers.name,erp_company.code` ตัวกรองบริษัทที่รับรหัสใช้ `erp_company.id,code`
- **บรรทัดเอกสาร** อ่าน `id,line_no,description,qty,unit,unit_price,amount` ภายใต้ UUID ของหัวเอกสารที่อ่านได้ รายการยาวแสดง 50 บรรทัดแรกพร้อมสัญญาณว่ามีบรรทัดต่อ

| เครื่องมือ | เมนู | ตารางและความหมาย |
|---|---|---|
| search_quotations | quotation | QT ทุกสถานะนอกถังขยะ ค้นชื่อ เลขที่ ลูกค้า และวันที่พิมพ์ |
| get_quotation | quotation | QT เพิ่ม subtotal, vat_amount, vat_rate, vat_mode, discount, valid_until และ erp_quotation_items ตาม quotation_id ถ้าเลขซ้ำให้เลือกบริษัท |
| quotation_totals | quotation | QT รวม total ตามวันที่พิมพ์ ตัดร่าง ยกเลิก และถังขยะ แยกเดือน บริษัท ลูกค้า หรือสถานะ |
| search_purchase_orders | purchase | PO ทุกสถานะนอกถังขยะ แยกประเภทในประเทศ/นำเข้าและผู้ขาย |
| get_purchase_order | purchase | PO เพิ่ม subtotal, vat_amount, vat_rate, vat_mode, discount, shipping และ erp_po_items ตาม po_id |
| purchase_totals | purchase | PO ใช้ total และอัตราแลกเปลี่ยนที่บันทึกในใบ แจ้งจำนวนใบที่ขาดยอดหรืออัตรา “รอรับของ” คือ issued/sent/ordered/partial |
| search_invoices | finance | INV ตามสถานะ ลูกค้า บริษัท หรือช่วงออกเอกสาร |
| receivables_aging | finance | INV สถานะ issued/partial และยอดคงเหลือบวก จัดอายุด้วย due_date แยกไม่กำหนดวันครบ จัดลูกหนี้ตามยอดคงเหลือ |
| search_receipts | finance | erp_receipts.id,doc_no,doc_date,amount,wht_amount,invoice_id และรหัสบริษัท เงินสดรับ = amount ลิงก์เปิดใบแจ้งหนี้ที่แสดงใบรับชำระนั้น |
| search_expenses | finance | erp_expenses.id,doc_no,doc_date,amount,description,category,vat_amount,paid,paid_date และรหัสบริษัท เลือกยอดบันทึกก่อน VAT หรือยอดจ่ายจริงรวม VAT ตาม paid_date |
| search_projects | projects | erp_projects.id,code,name,status,start_date,end_date,contract_value,bid_result (bid_result ส่งเป็นคำไทยเฉพาะเมื่อบันทึกผลการเสนองานไว้) |
| search_bids | projects | งานประมูลคือโครงการ: อ่าน erp_projects.id,code,name,status,company_id,quotation_id,contract_value,fiscal_year_label,fiscal_year,dept_code,dept_name,product,quantity,unit_price,bid_result,winner,runner_up,bid_date กับ erp_company.id,code และใบเสนอราคาที่ชนะของโครงการที่ยังวางแผนอยู่ (กฎผลงานเดียวกับหน้า ภาพรวมโครงการ ใน `erp/bids-data.js`) เรียงมูลค่ามากไปน้อย ปีงบเป็นตัวเลข (70) = ทุกงบของปีนั้น ข้อความเต็ม = เฉพาะงบนั้น ลิงก์เปิดหน้าโครงการเดียวกับ search_projects จึงไม่ตอบงานเดียวกันซ้ำ |
| bid_summary | projects | ชุดเดียวกับ search_bids รวมมูลค่าสัญญาตามปีงบ กรม บริษัทที่ได้งาน สินค้า หรือผล พร้อมจำนวนงาน ได้รับงาน/ไม่ได้งาน/ไม่ได้เข้าร่วม/รอผล และอัตราได้งานจากงานที่เข้าร่วม โครงการที่ยกเลิกเองโดยไม่มีผลไม่นับ |
| search_guarantees | finance | erp_guarantees.id,company_code,subject,letter_no,agency_code,agency_name,bank,guarantee_type,guarantee_amount,job_value,start_date,end_date,returned,monthly_fee,fiscal_year เฉพาะ deleted_at ว่าง เปิดหนังสือด้วยลิงก์อ้างอิงได้ |
| guarantee_summary | finance | อ่านคอลัมน์เดียวกับ search_guarantees รวมจำนวน ภาระที่ยังมีผล ค่าธรรมเนียม ใกล้ครบ 90 วัน เลยกำหนด และรอออก ตาม erp/guarantee-rules.js |
| project_profit | finance | erp_project_summary.project_id,code,name,invoiced,po_cost,import_cost,expense_cost,po_missing_cost_count วางบิลก่อน VAT หักต้นทุนซื้อ นำเข้า และค่าใช้จ่ายอื่น ตรงกับฐานเริ่มต้นของรายงานกำไร |
| monthly_finance | finance | erp_invoices.id,doc_date,subtotal,status / erp_receipts.id,doc_date,amount,wht_amount / erp_expenses.id,doc_date,amount,vat_amount,paid,paid_date ตัวกรอง company_id ปีปัจจุบันถึงวันนี้ รับเงินสดไม่รวม WHT หักรายจ่ายที่จ่ายแล้วรวม VAT |
| cost_jobs | cost | erp_cost_reports.id,company,job_name,customer,cost_date,sales,total_cost,net |
| lookup_customers | master | erp_customers.id,code,name กรอง active และ deleted_at |
| lookup_suppliers | master | erp_suppliers.id,code,name,country กรอง active และ deleted_at |
| timeline_tasks | timeline | tasks.id,title,start_date,end_date,status,progress งานที่เสร็จแล้วแยกจากงานเลยกำหนด งานถัดไปเริ่มภายใน 7 วัน |
| document_counts | ตามแต่ละกลุ่ม | นับ id ของ QT/PO/INV เฉพาะกลุ่ม quotation/purchase/finance ที่เปิดอยู่ ทุกสถานะ นอกถังขยะ เลือกช่วงได้ สำหรับ QT ที่เลือกช่วง อ่าน id,date_label,doc_date เพื่อใช้วันที่พิมพ์จริง |

สูตรอายุหนี้ กระแสเงินสด ช่วงปี และการปัดสตางค์ใช้ `erp/exec-data.js` การอ่านวันที่ไทยและการแปลงสกุลเงินใช้ `erp/report-values.js` ร่วมกับกราฟ การค้นที่ต้องอ่านหลายหน้ามีเพดาน 4,000 แถวต่อการอ่านหนึ่งแหล่ง ถ้าเกิน ระบบให้ระบุช่วงแคบลงและไม่นำยอดบางส่วนมาตอบ

## ข้อมูลสนทนาและขอบเขตการใช้งาน

- ประวัติอยู่ในหน่วยความจำของแท็บ ล้างได้ทันที ล้างเมื่อเปลี่ยนบัญชี/ออกจากระบบ/โหลดหน้าใหม่ ส่งบริบทได้สูงสุด 8 คำถามรวมข้อปัจจุบัน และข้อความตัดตอนของคำตอบก่อนหน้าไม่เกิน 720 ตัวอักษรต่อครั้ง เมื่อบัญชี บทบาท หรือชุดเครื่องมือเปลี่ยน เซิร์ฟเวอร์ตัดบริบทเดิมก่อนเรียก AI
- เซิร์ฟเวอร์เก็บเพียงเวลาที่บัญชีถามในหน่วยความจำของ worker จำกัด 20 คำถามต่อ 10 นาทีต่อบัญชี **ต่อ worker** การเริ่ม worker ใหม่หรือกระจายหลาย worker ทำให้โควตานี้แยกกัน บันทึกสนทนา คีย์ และข้อมูลแถวไม่ถูกเขียนลงฐานข้อมูลหรือ application log ผู้ให้บริการ AI ประมวลผลข้อมูลตามข้อกำหนดบัญชีที่ Manager เลือก
- คำถามละ 1,200 ตัวอักษร ตัวคำขอสูงสุด 48,000 ไบต์ ใช้เครื่องมือได้ 6 รอบ รวม 12 ครั้ง ภายใน 30 วินาที จำกัดคำตอบผู้ให้บริการ 900 โทเคนต่อรอบ ผลลัพธ์รายการให้โมเดลไม่เกิน 50 แถวต่อรายการ มีเพดานขนาดรวมของข้อมูลที่ส่งเข้ารอบถัดไป
- เซิร์ฟเวอร์สร้างลิงก์จากเอกสารที่เครื่องมืออ่านจริง บราวเซอร์แสดงข้อความเป็นตัวอักษรและรับเฉพาะเส้นทาง ERP ที่กำหนด เลขซ้ำข้ามบริษัทแสดงลิงก์แยกตามผู้ออก
- คำสั่งของระบบกำหนดให้ผู้ช่วยใช้ภาษาไทย ระบุช่วงเวลา นิยาม หน่วยเงินและแหล่งข้อมูล คำตอบจากโมเดลจริงต้องตรวจเทียบเอกสารต้นทางในการทดสอบหลังตั้งคีย์

รายละเอียดรูปแบบข้อความของผู้ให้บริการและการตรวจสิทธิ์อยู่ใน [Anthropic tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools), [OpenAI function calling](https://platform.openai.com/docs/guides/function-calling) และ [Supabase function authentication](https://supabase.com/docs/guides/functions/auth).
