# J2 · ผลตรวจรับสัญญาตัวอย่าง 0.3.0

29 ธันวาคม 2569 · ปิด J2 ในขอบเขต [แผนทีม](../../superpowers/plans/2026-12-25-safeflow-0.3.0-implementation.md) · [PR ร่วม #33](https://github.com/PavaritPramual/safeflow-studio/pull/33)

Teeramet ตรวจ [P1 และข้อเสนอ J2-01–02](https://github.com/PavaritPramual/safeflow-studio/pull/33#pullrequestreview-6528578432) และ [ผล T1 ฉบับแก้](https://github.com/PavaritPramual/safeflow-studio/pull/33#issuecomment-8175055049) ฝั่ง Pavarit ตรวจซ้ำด้วย Codex บน Windows จาก [Studio ccfacd0](https://github.com/PavaritPramual/safeflow-studio/commit/ccfacd00c5a94dbbe635d06a9d0a8a018f768779) กับ [Core ec83f5f](https://github.com/PavaritPramual/safeflow-studio/commit/ec83f5f553edb5be110a5f34176231f40d5c8ad2) รวมที่ [11854b4](https://github.com/PavaritPramual/safeflow-studio/commit/11854b41dd5e1281d1de89f664659bbdccd5951f) โดยเก็บต้นฉบับทั้งสองสายไว้ใน Git

## ขอบเขตที่ปิด

- ใช้ [ข้อ 2–3 ของ Draft 3](studio/draft-3/README.md) เป็นเกณฑ์จับคู่ตัวอย่าง [Core](core/decisions) กับ [Studio](studio/draft-3/decisions) ตามชื่อไฟล์และ caseId รักษารูปแบบ v1 แยกชั้นนิยาม `safeflow.model/0.3-draft.1`, คำตัดสิน `0.3.0-studio-draft.3` และประวัติ `home-history-p1-draft.3`
- [CE29](studio/ce29-reset.json) คง state เดิมสี่ฟิลด์ ใช้ snapshot อ่าน currentRunId กับ state พร้อมกัน reset ติดตามใช้ expectedRunId และ resetToken ครบคู่พร้อม requireRequestIds=true ค้น token เดิมก่อนตรวจรอบและสิทธิ์สร้างรอบใหม่ ห้าม reset แบบเก่าข้ามรอบติดตาม ผลซ้ำแยก createdRunId จาก currentRunId ส่วน [CE28](studio/ce28-retry.json) ตรวจรอบก่อน requestId ห้ามเขียนหรือเรียกอุปกรณ์ซ้ำ
- ตรวจ ID และช่วงตัวเลขตาม [schema](studio/draft-3/decision.schema.json) แยก Controlled ms กับ Live ns ตามข้อ 2 ใช้ semanticHash จาก Rust เมื่อรันจริง ผูกนโยบายและ caseId ถูกฉบับก่อนนำผลไปใช้ เก็บ ID ที่ประเมินแยกจากที่ใช้จริง เก็บ diagnostic.code ตรงกับ reasonCode พร้อม path และตำแหน่งที่เกี่ยวข้องของ CE15
- CE10, CE15, SOURCE จบก่อนตรวจ guard จึงเป็น null ส่วน CE09-MISSING ผ่าน Boolean แล้วจึงเป็น [] รายละเอียด readback และการส่งออกตามข้อ 3 ห้ามเติมบิตจากคำทำนายหรือส่งออก token
- [M6-BEFORE, M6-AFTER และ CE31](studio/draft-3/history.json) ใช้เกณฑ์ allow แล้วหยุดรอบ HTTP 500 สองกรณีแรกใช้ RESET_DIVERGENCE ที่ 0/1 การเรียก กรณีสุดท้ายใช้ DUPLICATE_EXECUTION ที่ 2 การเรียกแม้ปลายทางตรง การส่ง HTTP ซ้ำตาม CE28 เป็นคนละกรณี

## หลักฐาน

| รายการ | ผลตรวจออฟไลน์ |
| --- | --- |
| ก่อนแก้ที่ 4f6623d | อินพุต 12/12 คำตัดสิน 9/12 ย้อนดู [ผลเดิม](J2-review.md) |
| หลังแก้ที่ ec83f5f | อินพุต 12/12 คำตัดสิน 12/12 ต่างกัน 0 คู่ ใช้ค่า failedGuardIds จริง ไม่มีการแทนค่าชุดเก่า |
| ไบต์ T1 | 45/45 ตรง [รายการ](core/SHA256SUMS.txt) เก็บ LF ตาม .gitattributes ค่า SHA-256 ของรายการคือ `56cbb930e097772b4196c363f45ace57a06fbee18670d15d995ca92621fe654e` |
| [วิธีตรวจซ้ำ](studio/draft-3/README.md) | Node.js 24.19.0 ผ่าน 33/33 ตรวจ schema 12/12 ปฏิเสธข้อมูลผิด 17/17 ทั้งก่อนและหลังเลิกยอมรับ manifest เก่า |
| ทดสอบการย้อนรุ่นแยกในสำเนา | แทนชุด Core ด้วย 4f6623d แล้วใช้ชุดตรวจใหม่ พบข้อผิดพลาด 7/33 รวมทั้งสามกรณีที่ต้องแก้ |
| [Core #32](https://github.com/PavaritPramual/safeflow-studio/pull/32#pullrequestreview-6539987023) | ตรวจ R01–R02 ที่ 4153029 ผ่าน รวมเข้า dev ที่ d9f6de2 แล้ว |

## งานส่งต่อ J3

ผลข้างต้นยืนยันข้อมูลคาดหมายเท่านั้น ตรวจ HTTP จริงและผลส่งออกใหม่บน commit ที่รวมแล้ว เริ่มจาก v1, CE28 และ CE29 ตรวจ M6/CE31 ด้วยหลักฐานจำนวนการเรียกจริงจากขอบอุปกรณ์ เก็บผล S1–S7 ที่ยังไม่รันหรือยังขาดหลักฐานแยกจากกรณีผ่าน ยังไม่รับรอง Active, ผลประเมิน P* หรือการส่งมอบรุ่น
