# บันทึกตรวจรับ SafeFlow Studio 0.3.0

31 ธันวาคม 2569 · **ปิด J3 และรับรุ่น 0.3.0 บน `dev`** ตาม [แผน v1.6](implementation-plan.md#milestones) และ [เกณฑ์ S1–S7](test-plan.md#v030) พร้อมข้อตกลง S4 ด้านล่าง เก็บ `main` สำหรับส่งมอบ

## ขอบเขตและฐานที่ตรวจ

- [J1](project-state.md#j1) ตรึง HOME-030-S1 P* v1.0 สำหรับชุดทบทวนร่วม 32 ขั้น [J2](experiments/0.3.0/J2-acceptance.md) ปิดสัญญาตัวอย่างออฟไลน์แล้ว คำตอบที่ทบทวนร่วมกันใช้เป็นข้อมูลอ้างอิง แยกจากผลทดลองอิสระ
- [#38](https://github.com/PavaritPramual/safeflow-studio/pull/38) และ [#39](https://github.com/PavaritPramual/safeflow-studio/pull/39) เชื่อม Core กับ Studio ที่ [ba983ef](https://github.com/PavaritPramual/safeflow-studio/commit/ba983ef58aefbe95a202c1573eeda0802fc42060) ทั้งสองฝั่งตรวจฐานนี้ [CI](https://github.com/PavaritPramual/safeflow-studio/actions/runs/52730668220) และ [Rust and Studio](https://github.com/PavaritPramual/safeflow-studio/actions/runs/52730668038) ผ่าน [#40](https://github.com/PavaritPramual/safeflow-studio/pull/40) เพิ่มรายงานทวนผลและข้อเสนอ S4 ส่วนการปิดรุ่นเปลี่ยนเฉพาะเอกสาร
- Pavarit ตรวจบน Windows และ Docker Desktop Linux ด้วย Rust 1.96.1, Node 24.19.0 และ Chromium เก็บผลดิบที่ `RM/reviews/2026-12-30-J3-9-dev/` และส่งให้ Teeramet ใน `12-SafeFlow-0.3.0-J3.9-ba983ef.zip` ค่า SHA-256 คือ `da749a17b134a7acc49cfc65ae6519a4073a8cc45d3a77507390e5631c26b2c5`
- Teeramet ตรวจไฟล์ชุดเดียวกันและรันซ้ำบน Linux ด้วย Rust 1.96.0 และ Node 24.19.0 ดู [วิธีตรวจและผลแยกตามแหล่งที่มา](experiments/0.3.0/J3.9-core-review.md) ข้อความรอยืนยันในรายงานก่อนหน้านี้เป็นสถานะ ณ วันตรวจ ให้ใช้บันทึกฉบับนี้สำหรับผลตัดสิน

<a id="s4"></a>

## ข้อตกลงร่วม S4 เฉพาะ 0.3.0

Teeramet [เห็นชอบในรายงานข้อเสนอ 13](https://github.com/PavaritPramual/safeflow-studio/blob/a412a75b767a97ae16bcc89c9c7631b28c0df43b/docs/experiments/0.3.0/J3.9-core-review.md#L109-L155) และ Pavarit [ยืนยันในรีวิว #40](https://github.com/PavaritPramual/safeflow-studio/pull/40#pullrequestreview-6572811775) ให้ปรับเฉพาะคำว่า “คำขอชนกันสองเครื่อง” ใน [แผนเดิม](https://github.com/PavaritPramual/safeflow-studio/blob/ba983ef58aefbe95a202c1573eeda0802fc42060/docs/test-plan.md#v030) เป็นการส่งคำขอที่ช่วงเวลาซ้อนกันจากลูกข่ายสอง IP บน Docker host เดียว ใช้ API เดียวกันและอ้างรอบเดียวกันในแต่ละคู่ เกณฑ์อื่นของ S4 คงเดิม

เหตุผลคือเราต้องการตรวจว่าการส่งซ้ำหรือส่งข้อมูลขัดกันมีผลต่อ **ตัวจำลองและประวัติชุดเดียวกัน** อย่างไร [สคริปต์สองลูกข่าย](../scripts/test-j3-clients.mjs) ตรวจผลตอบกลับและประวัติก่อนพิมพ์ PASS ฝั่ง Pavarit รันจริง ส่วน Teeramet ทวน `clients.txt` กับสคริปต์ เวลาซ้อนคำนวณจากเวลารับที่เร็วกว่า ลบเวลาส่งที่ช้ากว่า เรียงสถานะตามลูกข่าย A/B

| กรณี | HTTP A/B | ซ้อน (ms) | สิ่งที่ตรวจผ่าน |
|---|---|---:|---|
| reset ด้วย token เดียวกัน | 200/200 | 3.1250 | สร้างรอบเดียว อีกคำขอได้ผลเดิม |
| ส่ง ac.off ซ้ำด้วย K1 | 200/200 | 1.1934 | ประวัติหนึ่งรายการ ส่งคำสั่งอุปกรณ์ครั้งเดียว |
| K1 เดิมกับ ac.off และ fan.on | 200/409 | 1.5700 | คืนผลเดิมและปฏิเสธข้อมูลที่ขัดกัน สถานะกับประวัติไม่เปลี่ยน |
| reset คนละ token | 409/200 | 1.4824 | B สร้างรอบใหม่ A ได้ STALE_RUN ประวัติเดิมคงอยู่ รอบใหม่เริ่มว่าง |

ไฟล์ `A.json` และ `B.json` เป็นการทวนอีกชุดจากสองโปรเซส Windows เครื่องเดียว ได้ 200/409 ซ้อน 5 ms และรอบใหม่ตรงกัน ตัวตรวจปฏิเสธการใช้ A ซ้ำแทน B

**งานติดตาม** ยังไม่ได้ทดสอบข้ามเครื่องจริง ช่วงซ้อนที่ลูกข่ายไม่ยืนยันการเข้า lock พร้อมกันหรือครอบคลุมทุกลำดับ ก่อนสรุปเรื่องเครือข่ายข้ามเครื่องให้ทวนตาม [วิธีเตรียมเครื่อง A และ B](experiments/0.3.0/J3-studio-readiness.md) เก็บข้อมูลการซิงก์และความคลาดเคลื่อนของนาฬิกา ตรวจช่วงซ้อนหลังหักความไม่แน่นอน ใช้ผลคู่ใหม่จากสองเครื่องจริง

## ผลตามเกณฑ์

| ข้อ | ผลที่รับในรุ่นนี้ | หลักฐานใน ZIP หรือ repo |
|---|---|---|
| S1 | ผ่านการตรวจไฟล์ T1 45/45 รวมการตรวจนิยามและ binding ตัวอย่างแก้ผิด 7 แบบถูกปฏิเสธพร้อมตำแหน่งและ ID | `rust.txt`, `core-probe.txt`, `j2.txt` |
| S2 / A02 | ผ่านในโปรไฟล์ pilot กฎ window-ac เดียว แฮชจากตัวประเมินตรง BASE ประวัติ 6 รอบตรงกับไฟล์เว็บ กลับลำดับแล้ว digest ต่าง ตรวจพบการแก้แฮชทีละหลัก ธีมเว็บและพิกัดไม่เปลี่ยนนิยาม การสลับหลายกฎที่ถูกต้องยังอยู่นอกโปรไฟล์ | [Core A02](../packages/automata-core/docs/evidence/a02/README.md), `export-check.txt`, `http-export.txt` |
| S3 | ผ่าน [ตารางป้อนตรง](../packages/automata-core/docs/home-oracle-16.md) 16/16 อนุญาต 7 ปฏิเสธ 9 ตรวจพบการปฏิเสธผิด CE16 ที่ 000/fan.on | `rust.txt`, `core-probe.txt` |
| S4 | ผ่านตามข้อตกลงข้างต้น รวม CE07, CE13-A/B, CE14, CE28–29, เวลาเศษ ms แบบ Controlled, การอ้างรอบเก่า, v1 และ R14 แบบจำลอง | `clients.txt`, `paired.txt`, `paired-negative.txt`, `ce28-29.json`, `rust.txt` |
| S5 | ผ่านในขอบเขตตัวอย่างเวลาและสัญญาข้อมูล CE01–12 รวม CE12-A/B/C/D ตรวจ CE24–25, M6 ก่อนและหลังส่ง และ CE31 ด้วยข้อมูลจำลอง แยกจากการดำเนินคำสั่งจริง | `compare.txt`, `web/fixtures/`, [เวลาและผลอ่านกลับ](../apps/api/tests/time_evidence.rs) |
| S6 | ผ่านเว็บ 118/118 รวมสี่หน้า สองธีม สี่ขนาด เทียบ HTTP กับไฟล์ H1–H4 และ NEW-01/02 ครบ 6 รอบ 16 ขั้น หลังหยุด API ผ่าน 36 ข้าม 2 ข้อที่ต้องใช้บริการ เปิดซ้ำครบ 6/6 | `web-live.txt`, `web-offline.txt`, `web/`, `http/` |
| S7 | ผ่านการตรวจความพร้อม UPPAAL 5.0.0 บน tiny.xml ทั้งสองฝ่ายได้สูตรแรกจริง สูตรที่สองเท็จ ตัวอ่านปฏิเสธรายงานผิด 6/6 ยังไม่มีผลทวนสอบบ้านจากการทดสอบนี้ | `s7-local.txt`, [ผล Teeramet](https://github.com/PavaritPramual/safeflow-studio/blob/a412a75b767a97ae16bcc89c9c7631b28c0df43b/docs/experiments/0.3.0/J3.9-core-review.md#L70-L107) |

ผล workspace ผ่าน 93 ข้อ อีก 3 ข้อผ่านเมื่อแยกรัน T1 สองข้อและ live_home_scenarios หนึ่งข้อ ชุด J2 ผ่าน 33/33 ตรวจ fmt, Clippy, TypeScript และการสร้าง container ใหม่จาก `recreate.json` แล้ว

ชุดสถานการณ์ใช้ 6 กรณี 7 คำตัดสินต่อโหมดใน `scenarios/20261230T102818936Z-ba983ef5/` ผล Live อนุญาตผิด 0/4 ปฏิเสธผิด 0/3 invalid 0 และข้าม 0 แยกผล Controlled Adapter ที่ใช้คำตอบกำหนดไว้จาก Controlled Core และ Live HTTP ห้ามบวกการรันซ้ำหรือ 16 คู่ป้อนตรงเป็นตัวอย่างอิสระเพิ่ม

## การทวนและงานถัดไป

ใช้ Node 24 รัน `node verify.mjs` จากโฟลเดอร์ที่แตก ZIP เพื่อตรวจรายงานสามโหมด ตารางป้อนตรงและไฟล์เว็บ จากนั้นทวน S4 แยกตาม [คำสั่งและผลตรวจคู่ลูกข่าย](experiments/0.3.0/J3.9-core-review.md) ใช้ [ขั้นที่ 4 ของแผนร่วม](superpowers/plans/2026-12-25-safeflow-0.3.0-implementation.md) สำหรับการรันระบบซ้ำ

ขั้นถัดไปคือ [0.4.0](test-plan.md#verify) สำหรับ `ac.on` ระบบเวลาและการทวนสอบโมเดลบ้าน การรับรุ่นนี้ยังไม่เปิด Active หรือให้ AI ควบคุมอุปกรณ์
