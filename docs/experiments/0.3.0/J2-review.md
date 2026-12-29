# J2 · ผลเทียบจากฝั่ง Studio

บันทึกนี้เก็บผลก่อนแก้ ดู [ผลตรวจรับ J2 วันที่ 29 ธันวาคม 2569](J2-acceptance.md) สำหรับฉบับล่าสุด

28 ธันวาคม 2569 · ฝั่ง Pavarit · สถานะ **ตรวจตัวอย่างแล้ว รอข้อยุติร่วม** · ฐาน dev `f4189ae`

ตรวจ [P1 ร่าง 2](studio/README.md) ที่ [9977bec](https://github.com/PavaritPramual/safeflow-studio/commit/9977becf329e28a46a02c81de9e687805a1aab17) เทียบ [T1](core/README.md) ของ Teeramet ที่ [754b374](https://github.com/PavaritPramual/safeflow-studio/commit/754b374f0aeaa760cac544ee95627846c6f711db) และ [ผลเทียบฝั่ง Core](core/J2-comparison.md) ที่ [4f6623d](https://github.com/PavaritPramual/safeflow-studio/commit/4f6623dce92f2e0920d213cc77653ec5be43b3ea) สำเนารวมที่ `670ee94` เก็บต้นฉบับทั้งคู่ ข้อความเรื่องงานที่ยังรอในต้นฉบับอ้างถึงวันจัดทำแต่ละฉบับ

## ผลเทียบ 12 กรณี

[ตัวตรวจ J2](j2.test.mjs) อ่าน P1 หกไฟล์รวม 36 exchanges แยกคำสั่งใหม่ออกจากคำขอซ้ำ การอ่านบ้าน เหตุภายนอก และ reset เทียบกับ [ผลคาดหมาย T1](core/decisions) ตาม [C06–C07](../../core-contract.md#c06) ตัวเลขอ้างตำแหน่งใน P1 เป็น index เริ่มที่ 0 ใต้ `/exchanges/{index}/expectedResponse/body`

เทียบอินพุต `state → stateBefore`, `command`, `nowMs → evaluatedAt` และ `clocks` ที่เป็น elapsed ms พร้อมผลเก้าช่อง `outcome`, `reasonCode`, `evaluatedTransitionId`, `predictedState`, `proposedReset`, `violatedBefore`, `relatedRuleIds`, `candidateViolations` และ `failedGuardIds` ตรวจชุดกฎผ่านข้อมูลประจำรอบแยกต่างหาก

| T1 | P1 | ผลตรวจจาก Studio |
| --- | --- | --- |
| BOUNDARY | [M6 ก่อน](studio/m6-before.json) และ [M6 หลัง](studio/m6-after.json) index 1 | ตรง 13 ช่องทั้งสองไฟล์ นับเป็นกรณีเดียว ก่อน 000, ac.on ที่ 180050 ห่างจาก reset ที่ 50 ครบ 180000 ms คาด allow → 010 |
| ALLOW | [CE31](studio/ce31-duplicate.json) index 0 | ต่างที่เวลา 8 กับ 25 ms ผล Core เหมือนกัน ส่วน API มีการเรียกซ้ำสองครั้งและจบ HTTP 500 |
| RECOVER | [CE28](studio/ce28-retry.json) index 1 | ต่างที่เวลา 47 กับ 50 ms คาด allow 110 → 100 และเสนอ acRestMs ตรงกัน [v1 H1](studio/v1-h1.json) index 2 ใช้ชื่อเก่า |
| SOURCE | [CE28](studio/ce28-retry.json) index 3 | เทียบได้เฉพาะบางช่อง เหตุ NO_ENABLED_TRANSITION ร่วมกัน แต่ T1 เป็น 111/fan.on ที่ 32 ms ส่วน P1 เป็น 100/ac.off ที่ 75 ms ต่างทั้งสี่ช่องอินพุตและ violatedBefore, relatedRuleIds, failedGuardIds |
| CE15 | ไม่มีคู่ | เส้นทับกัน ต้องตกก่อนรับโมเดล การป้อนตรงให้ invalid / AMBIGUOUS_TRANSITION ที่ guard ของ fan-b และอ้างถึง fan-a |
| CE16 | ไม่มีคู่ | โมเดลผ่าน determinism แต่ 000/fan.on ได้ deny ผิดจากเกณฑ์ allow → 001 ไม่มีเส้นหลัก เก็บเส้น fan-a, fan-b และ guard a1, w1 |
| CE16-SWAP | ไม่มีคู่ | สลับเส้นแล้วแฮชและ expectedCore ตรงกับ CE16 ทั้งชุด |
| CE09-MISSING | ไม่มีคู่ | 000/ac.on ต้องตรวจเวลาพักแต่ไม่มีค่า ได้ invalid / INVALID_CLOCK |
| CE09-W | ไม่มีคู่ | 100/ac.on ตกที่ w-closed ก่อนอ่านนาฬิกา ได้ deny |
| CE10 | ไม่มีคู่ | elapsed 51 เกิน now 50 ได้ invalid ก่อนตรวจหน้าต่าง ระบุ `/input/clocks/acRestMs` |
| POST | ไม่มีคู่ | 110/fan.on ผลสมมติ 111 ยังผิด window-ac ได้ deny เก็บ `candidateViolations=["window-ac"]` และ `predictedState=null` |
| THRESHOLD | ไม่มีคู่ | อินพุตเหมือน BOUNDARY แต่ T = 180001 จึง deny ที่ rest-ready คง T_ref = 180000 และแยกแฮชผู้สมัคร |

**รวม 1 ตรงในช่องร่วม / 3 เทียบได้บางส่วน / 8 ไม่มีคู่เดิม** ตารางคาดหมายในชุดทดสอบใหม่รองรับการตรวจฝั่ง Studio ครบ 12 กรณีที่ระดับ Core โดยยังไม่สร้างผล HTTP หรือประวัติอุปกรณ์ให้กรณีที่ไม่มีหลักฐาน การยืนยันโมเดลเดียวกันยังทำไม่ได้แม้ช่องร่วมตรงครบ เพราะ P1 ใส่ revision เป็น `P1-example` และเว้น semanticHash กับ oracleHash เป็น null

## ข้อเสนอให้ยืนยันร่วม

1. **ข้อมูลที่ยังไม่ได้ตรวจ** ให้ `failedGuardIds=null` สำหรับ SOURCE, CE10 และ CE15 เพราะหยุดก่อนประเมิน guard ขณะรัน ต้นฉบับ T1 ใส่ `[]` ทั้งสามกรณี ส่วน P1 CE28 K2 ใช้ null เมื่อไม่มี source สอดคล้องกับ [ข้อเสนอของ Teeramet](core/J2-comparison.md) ให้คง `[]` เมื่อประเมินแล้วไม่มี guard ที่ตก เช่น CE09-MISSING ผ่าน Boolean ก่อนขาดประวัติ และให้ `proposedReset=[]` เมื่อไม่มีข้อเสนอ ห้ามแปลงทุกอาร์เรย์ว่างเป็น null
2. **คงเหตุและ ID** ร่างประวัติ P1 ขาด reason และ relatedTransitionIds ในตัวอย่างคำสั่งใหม่ รวมถึง diagnostic สำหรับ invalid ให้ Core ส่งรายการที่เกี่ยวข้องครบเมื่อไม่มีผู้ชนะ โดยเก็บ evaluatedTransitionId เป็น null ไม่คัดลอกไปเป็น appliedTransitionId อัตโนมัติ ให้ API คง reasonCode เดิมและแยก failureReason ออกจากผล Core ไม่เดาจากข้อความแปล
3. **รุ่นและเวลา** แยก `safeflow.model/0.3-draft.1` ออกจาก `home-history-p1-draft.2` แปลงกฎ version ↔ revision หลังเทียบ ID กับเนื้อหาและตรวจช่วง 1–4294967295 ใช้ ID ตามตัวพิมพ์และขอบเขตชนิดใน T1 ใช้เลขจำนวนเต็ม 0–9007199254740991 สำหรับ Controlled ms ส่วน Live ns ใช้สตริงฐานสิบ ลบก่อนตัดเศษ ยังไม่มีหลักฐาน Live คู่กัน
4. **หลักฐานประจำรอบ** แยก model semanticHash, oracleHash, trace digest, build และสถานะอนุญาต รักษาต้นทางของฟิลด์ที่อ่านไม่ได้ แยก notRead ใน M6 ก่อนส่ง, unknown ใน CE25, ไม่ได้บันทึกในรุ่นเก่า และไม่เกี่ยวข้อง ห้ามแทนด้วย 000 ให้กำหนดรูปแบบส่งออกสองสถานะหลังร่วมกันก่อนปิด J2

## ตรวจเทียบ dev และ PR #32

- [Adapter](../../../apps/api/src/core_adapter.rs) ส่ง W/A/F กับเวลาของเซิร์ฟเวอร์ อนุญาตเฉพาะ ac.off และ fan.on ส่วน window.open/close เป็นเหตุภายนอก [ทะเบียน T1](core/reference.json) เริ่ม 010 กฎ window-ac รุ่น 1 การเพิ่ม ac.on อยู่ใน home-timed-fixture [ขอบเขต EFSM → TA](core/MAPPING.md) แยกเวลาอ้างอิงกับเวลาของโมเดลและตรวจที่ Idle ยังไม่ยืนยัน XML บ้าน
- [เส้นทาง HTTP](../../../apps/api/src/lib.rs) และ [การเริ่มรอบ](../../../apps/api/src/home/reset.rs) มี snapshot, RESET_TOKEN_REQUIRED, createdRunId, currentRunId, replayed และ isCurrent แล้ว CE29 ส่ง Z1 เดิมได้ผลสร้าง R1 ขณะที่รอบปัจจุบันเป็น R2 ตรวจ token เดิมก่อนตรวจสิทธิ์สร้างรอบใหม่ ส่วนคำขอเขียนตรวจรอบก่อน requestId ตาม [C05](../../core-contract.md#c05) โหมด pilot ยังไม่มี build ที่ยืนยันสิทธิ์กำกับ AI
- [ประวัติจริง](../../../apps/api/src/home.rs) มี binding กับ entries และ [ข้อมูลเวลา](../../../apps/api/src/home/timing.rs) แต่ยังไม่ได้ส่งทุกรายการตาม P1 และ T1 เช่น failedGuardIds และ candidateViolations ฝั่ง v1 แยก transitionId กับเส้นที่ใช้จริง และตีความ reset เป็นข้อเสนอเฉพาะเมื่อยืนยันที่มาได้ ห้ามสร้างหลักฐานย้อนหลังจากช่องที่หาย
- [ตัวอย่าง API ฝั่ง P3](../../../apps/api/tests/fixtures/device-failures.json) ตรงกับ P1 ครบช่องที่ P3 ระบุสำหรับ M6 ก่อนส่ง (skipped, 0 ครั้ง), M6 หลังส่ง (applied, 1 ครั้ง) และ CE31 (applied, 2 ครั้ง) ทั้งสามคาด allow และ HTTP 500 เสนอคง DUPLICATE_EXECUTION สำหรับ CE31 แยกจาก RESET_DIVERGENCE กับการส่ง HTTP ซ้ำ เงื่อนไขตอบ 500 ใน dev ยังไม่ครอบคลุม applied ที่เกิดการเรียกซ้ำ ตัวอย่าง P3 เป็นข้อมูลทดสอบออฟไลน์
- [Request Changes ใน PR #32](https://github.com/PavaritPramual/safeflow-studio/pull/32#pullrequestreview-6528052097) อ้าง `f9dacb3` ให้แก้ R01 การตรวจชุดกฎที่เรียกตรง และ R02 รหัสโมเดลเมื่อคีย์ซ้ำอยู่ก่อน model.id ตรวจซ้ำเมื่อมี commit ใหม่ ก่อนปิด J2 ให้ทั้งคู่ยืนยันชื่อฟิลด์และข้อเสนอข้างต้น ตรวจตัวอย่างที่แก้ แล้วแยกงานตรวจร่วม J3 ออกไป

## ทำซ้ำจากราก repo

```sh
node --test docs/experiments/0.3.0/studio/fixtures.test.mjs docs/experiments/0.3.0/j2.test.mjs
```

Node.js v24.19.0 ผ่าน 13/13 ข้อ รวม P1 เดิม 8 ข้อและ J2 เพิ่ม 5 ข้อ ตรวจ SHA-256 ต้นฉบับ T1 45/45 ไฟล์ อ่านดัชนี 21 นิยาม คาดผ่าน 7 ปฏิเสธ 14 จัดรูปเฉพาะเจ็ดตัวอย่างที่คาดผ่านได้ bytes และแฮชตรง 7/7 รวม TIME = LAYOUT = REORDER ≠ THRESHOLD และ CE16 = CE16-SWAP ตัวตรวจนี้จำกัดโดเมนตัวอย่าง ไม่ใช้แทน Rust validator และไม่แปลงไฟล์คีย์ซ้ำเป็น map ผลผ่านรวมการยืนยันว่าพบความต่างสามจุดตามคาด ยังไม่ใช่การตรวจรับ J2, การรัน HTTP จริง หรือการให้คะแนน P* 32 ขั้น
