# T1 · ตัวอย่างฝั่ง Core สำหรับ J1 ของ SafeFlow 0.4.0

1 มกราคม 2570 · Teeramet · ฐาน dev `bf6f3940054dae784967f8789be21ab7cfea2c17` หลังรวม [แผน 14–16](../../../superpowers/plans/2027-01-01-safeflow-0.4.0-implementation-14-16.md#work) และแก้ CE25 โค้ด Core ยังตรงกับฐานทบทวน `bf88594`

**ข้อมูลคาดหมายเพื่อทวนร่วม** ยังไม่ใช่ผลการตัดสินจาก Core 0.4.0 หรือผลของบ้านใน UPPAAL ตัวอย่างมาจาก [Test Plan](../../../test-plan.md#verify) และ [T1 เดิม](../../0.3.0/core/) ที่เห็นผลคาดแล้ว ไม่ถือเป็นชุดประเมินอิสระใหม่

- [นิยามรุ่นเวลา](model.json) และ [ตัวอย่างคำตัดสิน](decisions/) เปรียบเทียบกับ P1 ที่ชั้น Core ก่อนดูผล Runtime
- [ตัวอย่างงานทวนสอบและ MC04](verification/README.md) ตรวจรหัสกับความหมายที่ตกลงก่อนรับสำเนาแรก
- [การทดสอบเครื่องมือ](probe/README.md) Teeramet รันโมเดลเล็กบนเครื่องที่มีสิทธิ์แล้ว ผลตรงคาด 5/5 พร้อมพยานสองข้อและตัวอย่างค้านหนึ่งข้อ

## นิยามที่เสนอ

ใช้โครงสร้าง [TIME เดิม](../../0.3.0/core/models/TIME.json) โดยเสนอ schema `safeflow.model/0.4-draft.1`, profile `home-timed`, smart-home revision 3 และคงกฎ window-ac revision 1 เพื่อไม่ชนกับ pilot และ TIME revision 2 รอยืนยัน J1 ตัวอ่านฐาน 0.3.0 ยังไม่รับรุ่นที่เสนอ ห้ามส่งเป็นนิยามใช้งานหรือให้เว็บเลือกฉบับเอง

[canonical.json](canonical.json) จัดรูปเฉพาะ definition ตามหลัก C01 ของ [fixture.rs](../../../../packages/automata-core/src/home/fixture.rs) เรียง key กับชุดตาม ID รวม guard และ reset คงลำดับ decisionOrder ไม่รวม layout เข้ารหัส UTF-8 แบบกระชับ ไม่มี BOM หรือ newline ท้ายไฟล์ ค่า SHA-256 คาดหมายของนิยามนี้คือ `1e65e6d9f472213dc800027f7f64c82a42705757ce9c33dad38e40e62f307466` รอเทียบกับ Rust ใน T2 แยกจาก oracleHash ของ P1 และ traceDigest ของรอบจริง

บ้านเริ่ม 010 เรียง W/A/F ไม่มีประวัติปิด เหตุ window.open และ window.close เปลี่ยน W ภายนอกโดยไม่เรียกอุปกรณ์ คำสั่งตรวจ integrity → source → Boolean → history → clock → postState ทุกคำสั่งที่อนุญาตต้องไม่มี window-ac ในภาพคาด

| Transition ID | เหตุและเงื่อนไข | จุดสังเกตที่เสนอสำหรับ XML |
| --- | --- | --- |
| switch-ac-off | ac.off เมื่อ A=1 คาด A=0 เสนอ reset acRestMs | เก็บการเปลี่ยน A 1→0 และ reset ที่เกิดจริงแยกกัน |
| switch-fan-on | fan.on เมื่อ F=0 คาด F=1 | จำนวนส่งถึงพัดลมและค่าหลังส่ง |
| switch-ac-on | ac.on เมื่อ A=0 ตรวจ w-closed ก่อน rest-ready | เก็บภาพ W และ clock ก่อนใช้ผล แยกจุดตกของแต่ละ guard |

ใช้ semanticHash + transition ID + guard ID ตามกลับไปยังจุดตรวจที่ผูกกับฉบับ เรียงรายการแล้ว ID ยังต้องเดิม รุ่น 0.3.0 มี ID ในไฟล์ TIME แต่แปลงเป็น Guard ที่ไม่มี ID ใน [model.rs](../../../../packages/automata-core/src/model.rs) และ [evidence.rs](../../../../packages/automata-core/src/evidence.rs) จำกัด pilot จึงต้องรักษา ID ใน T2 ก่อนผูกตำแหน่งจริงใน T3b ชื่อสูตร หมายเลข และพยานอยู่ในรายงานทวนสอบ ห้ามอนุมานจาก reasonCode หรือข้อความบนเว็บ

## เทียบตัวอย่างทีละชั้น

แต่ละไฟล์เป็นจุดตัดสินที่เลือกจากกรณีแยกกัน `input` คือข้อมูลที่ Backend เตรียมให้ Core ส่วน `context` ระบุที่มาของเวลา ค่าประกอบที่แผนไม่ได้กำหนดเลือกให้รับและประเมินตรงกันหรืออ่านทันทีหากไม่มีกำหนดหน่วง `expectedRuntime` สมมติอุปกรณ์ปกติและแยกจาก `expectedCore` ไฟล์ป้อนตรงไม่มีผลอุปกรณ์

| กรณี | ภาพก่อน | พัก ms | คาดจาก Core | ความหมาย |
| --- | --- | ---: | --- | --- |
| [CE02](decisions/CE02.json) | 000 | 179999 | deny · rest-ready | ไม่ส่งและไม่เปิดเองเมื่อครบเวลา |
| [CE03](decisions/CE03.json) | 000 | 180000 | allow | ตรงขอบ คาด 010 |
| [CE04](decisions/CE04.json) | 000 | 180001 | allow | หลังขอบ คาด 010 |
| [CE12-A](decisions/CE12-A.json) | 000 | 179999.2 | deny · rest-ready | ลบ ns ก่อนตัดเศษ เก็บ 179999 ให้ Core ห้ามปัดเพื่อเทียบ XML |
| [CE12-B](decisions/CE12-B.json) | 000 | 180000 | allow | รับก่อนขอบ ประเมินเมื่อครบ |
| [CE12-C](decisions/CE12-C.json) | 000 | 179998 | deny · rest-ready | ประเมินปิด 50 ปิดจริงและ reset ที่ 52 ยืนยันที่ 55 |
| [CE12-D](decisions/CE12-D.json) | 100 | 180001 | deny · w-closed | รับที่ 180049 หน้าต่างเปิด 180050 ประเมิน 180051 |
| [CE09-MISSING](decisions/CE09-MISSING.json) | 000 | ขาด | invalid | ต้องใช้เวลา ตรวจ Boolean แล้วไม่ตก |
| [CE09-W](decisions/CE09-W.json) | 100 | ขาด | deny · w-closed | ไม่ต้องอ่าน clock เมื่อหน้าต่างเปิด |
| [CE10](decisions/CE10.json) | 100 | 51 ขณะ now=50 | invalid | ค่าผิดตั้งแต่ตรวจข้อมูล ยังไม่ตรวจ guard |
| [RECOVER](decisions/RECOVER.json) | 110 | ยังไม่มี | allow · ac.off | คาด 100 เสนอ reset แต่ยังยืนยันผลจริงไม่ได้ |

CE02 และ CE12-D ใช้เส้นที่ประเมิน switch-ac-on และเหตุผล GUARD_NOT_SATISFIED เหมือนกัน แต่ failedGuardIds ต่างกัน ทั้งสองไม่มี appliedTransitionId ที่ใช้จริง ส่ง 0 ครั้งและไม่ reset คง null เมื่อไม่ได้ตรวจและ [] เมื่อตรวจแล้วไม่พบรายการ ตามตัวอย่าง J2 เดิม

## ส่งต่อ J1

- Pavarit ตรึง P* และ T_ref=180000 แยกจากผู้สมัคร ทั้งคู่เทียบแหล่งเวลา ประวัติการปิดจริงกับเวลา reset การปิดกลุ่มและ retry ก่อนตกลง runtime-contract.md อย่าใช้ค่า xM ของผู้สมัครแทน xRef
- ใช้ RECOVER เทียบ CE24/25 ที่เริ่ม 110 คำทำนาย 100 เหมือนกัน CE24 อ่าน 111 เก็บ predictionMismatch ในรุ่นเก่า เสนอ mismatch ในรุ่นเวลา CE25 อ่านไม่ได้ให้ observedState, stateAfter และ violatedAfter เป็น null พร้อม readStatus=unknown ไม่มีการยืนยัน reset ทั้งสองกรณี แยกช่องที่ไฟล์เก่าไม่เคยเก็บ
- ทั้งคู่ตรึงตารางสูตรและเจ้าของหลักฐานใน verification-contract.md ก่อน T3a ตัวอย่างนี้ไม่สร้างสัญญาร่วมล่วงหน้า ทวนพฤติกรรมและคำอธิบายแยกกันตาม C09 หากยังจับคู่เวลาไม่ได้ให้บันทึกข้อจำกัดและรักษาจุดต่างแรกที่ยืนยันแล้ว
- ตรวจ SHA-256 จากโฟลเดอร์นี้ด้วย `sha256sum -c SHA256SUMS.txt` รายการตรวจไบต์ไฟล์ตัวอย่างไม่ใช่ผลรับรองโมเดล

## ผลตรวจไฟล์ก่อนส่งเทียบ

ตรวจข้อมูลแบบออฟไลน์เมื่อ 1 มกราคม 2570 ด้วย Python โดยไม่เรียก Runtime หรือตัวเชื่อม

- ตรวจ 11 ตัวอย่าง ได้แก่ allow 4, deny 5 และ invalid 2 ตรวจเวลาที่คำนวณจากข้อมูลต้นทางทั้ง 7 กรณี CE02–04 และ CE12-A–D ส่วน CE09 สองแบบ CE10 และ RECOVER คง input กับ expectedCore จากตัวอย่างเดิม
- เทียบ canonical กับ TIME หลังเปลี่ยนเฉพาะ schema, profile และ revision ของโมเดล ตรวจว่า semanticHash ของทั้ง 11 ตัวอย่างและตัวอย่างงานทวนสอบตรงกัน
- อ่าน sample.q ตามเลขข้อแล้วเทียบกับทะเบียนที่เขียนแยก ได้ความต่าง 0/2 ใน prepared.json และ 2/2 ใน swapped.json ยังไม่ได้วัดจำนวนเรียก verify ใน T3a
- ตรวจผลจาก [Terminal ของ Teeramet](probe/verifyta-terminal.txt) เทียบกับสูตรทั้งห้า รวมเวลาและสถานะปลายทางในเส้นทางข้อ 3–5 ผลนี้ครอบคลุมเฉพาะความพร้อมของเครื่องมือที่ขอบ 180000 ms
