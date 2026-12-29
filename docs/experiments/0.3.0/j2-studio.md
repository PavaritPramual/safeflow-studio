# 0.3.0 · ส่งต่องานจาก P1 และ T1 เข้าสู่ J2

เก็บข้อเสนอเริ่มต้นไว้เป็นประวัติ ดู [ผลตรวจรับร่วม J2](J2-acceptance.md) สำหรับข้อยุติและงานส่งต่อ J3

25 ธันวาคม 2569 · [แผนทีม](../../superpowers/plans/2026-12-25-safeflow-0.3.0-implementation.md) · [สัญญา](../../core-contract.md#c04) · [S1–S7](../../test-plan.md#v030) · [P1 ฉบับร่าง 2](studio/README.md)

**เริ่มที่ไฟล์ T1 เดิม** ฝั่ง Studio เทียบกับคำอธิบายของ Core ใน 08 และปรับ P1 แล้ว สาขานี้ยังไม่มีไฟล์ T1 จึงยังไม่ได้ยืนยันผลเทียบรายไฟล์หรือค่าแฮชของ Core ทั้งสองฝั่งใช้ Git เก็บไฟล์และผลตรวจ ไม่ต้องส่งข้อความยืนยันซ้ำ

## สิ่งที่เปลี่ยนจาก P1 ที่ 559855f

| เรื่อง | แนวทางที่ Studio ใช้ร่างตัวอย่าง | กรณีตรวจ |
| --- | --- | --- |
| อ่านบ้าน | คง GET `/api/v1/home/state` สี่ฟิลด์ เพิ่ม GET `/api/v1/home/snapshot` คืน `{currentRunId, state}` ใน lock เดียว | [CE29](studio/ce29-reset.json) เปรียบเทียบ legacy-state กับ current หลังส่ง Z1 เก่า รหัสต้องเป็น R2 และบิต 110 |
| เริ่มรอบ | POST `/api/v1/home/reset` เส้นเดิม ตรวจรูปแบบก่อน หากมี expectedRunId หรือ resetToken ต้องมีครบคู่และไม่ว่าง คำขอไม่ครบได้ 400 ห้ามลดไปใช้ legacy | โหมดเก็บหลักฐานใช้ทั้งคู่และ requireRequestIds=true ใช้ token เดิมกับ payload เปลี่ยนได้ 409 |
| ผู้เรียกเดิม | ยอมรับรูป v1 เดิมในรอบทดลอง legacy ที่ Backend อนุญาตเท่านั้น การใช้ `requireRequestIds` ใน v1 บังคับ ID เขียนข้อมูล แต่ไม่ได้ให้สิทธิ์สร้างรอบเก็บหลักฐาน | reset แบบเก่าในรอบเก็บหลักฐานได้ 409 เสนอรหัส RESET_TOKEN_REQUIRED รักษารอบ ประวัติ เวลาและสิทธิ์เดิม |
| การส่งซ้ำ | ค้น token ของ reset ก่อนตรวจรอบและสิทธิ์สร้างใหม่ เฉพาะ token ใหม่ตรวจรอบแล้วตรวจสิทธิ์และ build จริงก่อนสร้าง ส่วน events และ commands ตรวจรอบก่อนค้น requestId | [CE28](studio/ce28-retry.json) ส่งซ้ำไม่เพิ่ม sequence หรือจำนวนเรียก กรณีใช้งานใน process เดียว |
| เวลาและ ID | Controlled ใช้ ms จำนวนเต็ม 0 ถึง 9007199254740991 ตรวจช่วงของเครื่องมือแยก Live ใช้ ns ดิบเป็นสตริงฐานสิบ ลบก่อนตัดเศษ แยกเวลารับ ประเมิน เปลี่ยนจริงและยืนยัน | ทดสอบค่าขอบ ค่าติดลบ ค่าเกินและเศษ ms ใน Controlled แยก ID แบบ ASCII ตามตัวพิมพ์ ตรวจคีย์ซ้ำก่อนสร้าง map |
| นิยาม | เทียบ `safeflow.model/0.3-draft.1` จาก T1 กับทะเบียน Backend แยก definition กับ layout ชุดกฎรวม predicate และ revision | schema นิยามแยกจาก `home-history-p1-draft.2` ของประวัติ ห้ามให้ HTTP เลือกกฎหรือแก้เวลา |

## ตารางที่ต้องเทียบจากผล Core ก่อนต่อระบบ

| ฟิลด์หรือการกระทำ | Core | API และ Simulator |
| --- | --- | --- |
| outcome, reasonCode และ ID ที่เกี่ยวข้อง | ส่ง allow, deny หรือ invalid พร้อมเหตุผล | เก็บคำตัดสินเดิม แม้การใช้คำสั่งจะล้มเหลว ตรวจชนิดและลำดับ ID |
| evaluatedTransitionId / appliedTransitionId | ระบุเส้นที่ประเมินได้ตาม C06 กรณี CE16 ไม่มี primary transition | บันทึก applied เฉพาะเมื่อยืนยันผลอุปกรณ์แล้ว ห้ามคัดลอกจาก evaluated โดยอัตโนมัติ |
| proposedReset / confirmedReset | เสนอรายชื่อนาฬิกาเมื่อคำสั่งต้อง reset | ตรวจข้อเสนอก่อนส่ง ยืนยันเมื่อผลตรง ใช้เวลาเปลี่ยนจริง [M6 ก่อนส่ง](studio/m6-before.json) ไม่มีข้อเสนอ [M6 หลังส่ง](studio/m6-after.json) เสนอ acRestMs แต่ไม่ยืนยัน ทั้งคู่ใช้ RESET_DIVERGENCE |
| ผลการตรวจและภาพอุปกรณ์ | `null` เมื่อยังไม่ได้ประเมิน `[]` เมื่อตรวจแล้วไม่พบรายการ เช่น CE28 ก่อนตรวจ guard และหลังตรวจผลสมมติ | แยก Not read, Unknown, Not recorded และ Not applicable พร้อมสถานะกำกับ ห้ามใช้ predictedState หรือ 000 ทดแทน observedState |
| attemptCount | Core ตัดสินครั้งเดียวต่อคำขอใหม่ | [CE31](studio/ce31-duplicate.json) นับการส่งถึงอุปกรณ์จริง 2 ครั้ง ใช้ DUPLICATE_EXECUTION คง allow, applied, halted และ HTTP 500 แยกจากการส่ง HTTP ซ้ำ |

ชื่อเส้นทาง snapshot และรหัส RESET_TOKEN_REQUIRED เป็นข้อเสนอจาก Studio สำหรับ J2 เฉพาะตัวอย่างในไฟล์ที่มีอยู่ผ่านการตรวจแบบออฟไลน์ กรณีเรื่องสิทธิ์ เวลา Live และข้อมูลเก่ายังต้องทดสอบตาม S4–S6

## งานที่เริ่มได้ทันที

1. **Teeramet** เก็บ T1 ต้นฉบับใน `docs/experiments/0.3.0/core/` บนสาขาของตัวเองจาก dev ล่าสุด แยก commit ต้นฉบับออกจากการปรับหลังเทียบ ตรวจ manifest, cases.json, decisions, HASHES.md และ MAPPING.md ตามที่มีจริง ให้อ้างพาธและ commit แทนการส่ง ZIP ซ้ำ
2. **Teeramet** เพิ่ม `core/J2-comparison.md` เทียบทุกผล Core กับตารางด้านบน ระบุ case ID, JSON Pointer, ชื่อและชนิดฟิลด์, สิ่งที่ส่งได้จริง, จุดที่ต้องแปลงหรือยังขาด และผลตรวจ ระบุกรณีที่ P1 ยังไม่มีตัวอย่างคู่กันอย่างชัดเจน
3. **Pavarit** นำ commit T1 เดิมมาเทียบกับ P1 ในสาขางานร่วม ตรวจตัวอย่างซ้ำ รวบรวมข้อยุติพร้อมที่มา commit ผู้ตรวจและวันที่ เปิด PR ตัวอย่างร่วมเข้า dev เก็บข้อมูลที่ยังเทียบไม่ได้แยกจากผลผ่าน
4. **เตรียม T2 และ T3** เพิ่มกรณีทดสอบที่ไม่ผูกกับชื่อฟิลด์ร่าง เตรียมโมเดลเล็กและตรวจความพร้อม verifyta ได้ก่อน หลัง J2 ลงตัวจึงต่อส่วนที่พึ่งสัญญาร่วม แยก PR งาน Core และ Studio ตามแผน รักษา main สำหรับส่งมอบ

### หลักฐานสำหรับงาน Core

- T1 ตรวจยอดที่ระบุใน 08 คือ 21 นิยาม (คาดผ่าน 7 ตก 14) และ 12 ตัวอย่างผล ตรวจ TIME = LAYOUT = REORDER และ TIME ต่างจาก THRESHOLD คง T_ref = 180000 ms แยกจาก T ผู้สมัคร
- T2 ตรวจ CE15, CE16, CE26–27, binding, initial, reset และ canonicalization ตาม S1–S2 ผลที่ผิดต้องชี้ path, ID และสาเหตุ
- T3 ตรวจครบ 16 คู่ คาด allow 7 และ deny 9 ตรวจจับ false denial ที่ 000/fan.on ใน CE16 แยกจากชุดปกติ เก็บผล verifyta รายสูตรจริงและเท็จ ตรวจกรณีผลหาย หากเครื่องมือไม่พร้อมให้บันทึกอุปสรรคและทำส่วนที่เหลือต่อ
- เก็บคำสั่ง รุ่นเครื่องมือ commit จำนวนกรณีผ่าน ตก ยังไม่รัน ติดขัด และพาธหลักฐานใน Git หรือรายละเอียด PR ไม่ใส่ข้อมูลสิทธิ์ใช้งานหรือความลับ ผล fixture แยกจากผลรันจริง

คำสั่งจากราก repo ที่มีชุดทดสอบนั้น

```sh
node --test docs/experiments/0.3.0/studio/fixtures.test.mjs
cargo test --locked -p automata-core --test validation --test diagnostics --test matrix
cargo fmt --all -- --check
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
```
