# P1 Draft 3 · สัญญาข้อมูลฝั่ง Studio สำหรับ J2

28 ธันวาคม 2569 · Pavarit · **พร้อมเสนอให้ตรวจร่วม ยังไม่รับรอง J2**

อ้าง [Shared Contract v1.6 ข้อ C01–C07](../../../../core-contract.md#c01) และ [แผนทดสอบ S1–S7](../../../../test-plan.md#v030) เก็บ [P1 ร่าง 2](../README.md) จาก `9977bec` และ [T1](../../core/README.md) จาก `754b374` พร้อม [บันทึกของ Teeramet](../../core/J2-comparison.md) ที่ `4f6623d` ไว้ตามเดิม ฐานตรวจ `daddd5c` ดู [ข้อค้นพบก่อน Draft 3](../../J2-review.md)

**ขอบเขต** ข้อมูลทั้งหมดเป็นค่าคาดหมายแบบออฟไลน์สำหรับตรวจสัญญา แยกตัวอย่างป้อน Core ตรงออกจาก HTTP และประวัติการส่งคำสั่ง ทั้ง 12 คู่ใช้ snapshot และเวลาตรงกับ T1 ห้ามส่ง model, rules, clocks, fault หรือเวลาจากตัวอย่างเข้า HTTP เพื่อเลือกนโยบายเอง รุ่นนี้ยังไม่ให้สิทธิ์ Active

## 1. ตรวจทีละกรณี

แถวแรกถึงแถวที่แปดเติมคู่ที่เคยขาด อีกสี่แถวทำสำเนาอินพุตที่ตรงกับ T1 เพื่อเก็บเวลาและ fault ของ HTTP เดิมไว้ คลิกชื่อกรณีเพื่อดูตัวอย่าง Studio แล้วเทียบ [ต้นฉบับ Core](../../core/decisions) ตามชื่อไฟล์เดียวกัน บิตเรียงหน้าต่าง แอร์ พัดลม

| ตัวอย่าง Studio | ก่อน · คำสั่ง · เวลา ms | ผลที่ต้องเห็น |
| --- | --- | --- |
| [CE15](decisions/CE15.json) | 000 · fan.on · 50 | ปฏิเสธนิยามที่ guard ทับกัน ไม่มี semanticHash ตัวอย่างป้อนตรงได้ invalid / AMBIGUOUS_TRANSITION ชี้ fan-b และตำแหน่งของ fan-a |
| [CE16](decisions/CE16.json) | 000 · fan.on · 50 | deny ครั้งเดียว ไม่มีเส้นหลัก เก็บ fan-a, fan-b และ guard a1, w1 เกณฑ์อิสระคาด allow → 001 |
| [CE16-SWAP](decisions/CE16-SWAP.json) | 000 · fan.on · 50 | สลับเส้นแล้วยังคงแฮช เหตุผล และลำดับ ID ของ CE16 |
| [CE09-MISSING](decisions/CE09-MISSING.json) | 000 · ac.on · 50 | ผ่านเงื่อนไขหน้าต่าง ต้องอ่านเวลาพักแต่ไม่มีค่า จึง invalid / INVALID_CLOCK |
| [CE09-W](decisions/CE09-W.json) | 100 · ac.on · 50 | deny ที่ w-closed ก่อนต้องอ่านเวลา |
| [CE10](decisions/CE10.json) | 100 · ac.on · 50 | elapsed 51 เกินเวลาปัจจุบัน จึง invalid ก่อนตรวจหน้าต่าง ชี้ /input/clocks/acRestMs |
| [POST](decisions/POST.json) | 110 · fan.on · 29 | ผลสมมติ 111 ยังผิด window-ac จึง deny เก็บ candidateViolations และเว้นค่าคำทำนายเป็น null |
| [THRESHOLD](decisions/THRESHOLD.json) | 000 · ac.on · 180050 | elapsed 180000 ต่ำกว่า T ผู้สมัคร 180001 ได้ deny ที่ rest-ready แต่เกณฑ์อิสระคาด allow → 010 |
| [BOUNDARY](decisions/BOUNDARY.json) | 000 · ac.on · 180050 | elapsed ครบ 180000 พอดี ได้ allow → 010 ตรงขั้นที่สองของ M6 ทั้งสองแบบ |
| [ALLOW](decisions/ALLOW.json) | 010 · fan.on · 8 | allow → 011 ส่วน CE31 เดิมเกิดที่ 25 และมีการส่งซ้ำ |
| [RECOVER](decisions/RECOVER.json) | 110 · ac.off · 47 | allow → 100 เสนอ reset acRestMs ส่วน CE28 K1 เดิมเกิดที่ 50 |
| [SOURCE](decisions/SOURCE.json) | 111 · fan.on · 32 | deny ก่อนตรวจ guard เพราะพัดลมเปิดอยู่ คง window-ac ที่ผิดอยู่ก่อน ต่างจาก CE28 K2 ที่ 100/ac.off |

**ผลเทียบ** อินพุตตรง 12/12 คู่ ข้อมูลคำตัดสินตรง 9/12 เมื่อเทียบชื่อฟิลด์ที่จับคู่แล้วและแทน diagnostic ที่ไม่ได้ส่งด้วย null อีก 3 คู่ต่างเฉพาะ failedGuardIds ตามตารางด้านล่าง CE16, CE16-SWAP และ THRESHOLD เก็บผลปฏิเสธผิดของโมเดลผู้สมัครแยกจากผลนโยบายด้วย `policyComparison` มีตัวอย่าง 3 ไฟล์ แต่ CE16-SWAP ใช้ตรวจการสลับลำดับ ห้ามนับเป็นโจทย์ประเมินเพิ่ม

## 2. สัญญาคำตัดสิน

[JSON Schema](decision.schema.json) ใช้กับ `0.3.0-studio-draft.3` ชั้น `studio-decision-fixture` เท่านั้น ทุกช่องระดับบนต้องมีครบ ปฏิเสธฟิลด์นอกสัญญา แม้ข้อมูลที่เข้า Core จะตั้งใจผิด เช่น CE10 ให้เก็บข้อผิดพลาดนั้นเพื่อเทียบคำตอบ ห้ามซ่อมเวลาหรือแทนเวลาที่หายด้วย 0

| ตำแหน่ง T1 | ตำแหน่ง Studio และวิธีอ่าน |
| --- | --- |
| definitionCaseId, semanticHash | ตรึง `definitionCaseId`, `model.id`, `model.revision` และ `model.semanticHash` จาก [ดัชนีนิยาม](../../core/cases.json) ใช้แฮชตัวอย่างเฉพาะฉบับที่ผ่าน validation เมื่อรันจริงให้ใช้ค่าจาก Rust ไม่คำนวณในหน้าเว็บ |
| input.activeRuleIds | `rules` ระบุ ID กับ revision ให้ตรงเซตที่อนุมัติทั้งชุด รุ่นนี้มี window-ac ฉบับ 1 เท่านั้น ตรวจ predicate ตาม [ทะเบียน](../../core/reference.json) ห้ามเพิ่มกฎ ละกฎ หรือส่งซ้ำ |
| input.state, command, nowMs, clocks | `input.stateBefore` เป็น Boolean สามค่า `command` เป็นชื่อเหตุ `evaluatedAt` เป็นเวลาประเมิน `clocks` เก็บ elapsed การไม่มี acRestMs ต่างจาก 0 |
| expectedCore | `expectedDecision` คง outcome, reasonCode, reason, relatedRuleIds, violatedBefore, failedGuardIds, relatedTransitionIds, evaluatedTransitionId, candidateViolations, predictedState และ proposedReset แยกรหัสที่โปรแกรมใช้จากข้อความอธิบายต้นฉบับ |
| expectedCore.diagnostic | `expectedDecision.diagnostic` ใช้ null เมื่อไม่มี เมื่อ invalid เก็บ code กับ JSON Pointer ไปยังข้อมูลต้นทาง รวม elementId และ relatedPaths เมื่อมี CE15 ชี้นิยามดิบก่อนจัดเรียง |
| policyComparison | แยก verdict ตาม HOME-030-S1/1 กับคำตัดสินผู้สมัคร คง T_ref = 180000 ms ให้ใช้ null เมื่อไม่มีคู่เปรียบเทียบใน T1 |

### ประเด็นที่เสนอให้รับรองร่วม

| กรณี | T1 ดิบ | Draft 3 | เหตุผล |
| --- | --- | --- | --- |
| SOURCE | `[]` | `null` | ไม่มี source ที่ใช้งานได้ จึงไม่ได้ประเมิน guard |
| CE10 | `[]` | `null` | ข้อมูลเวลาเสียตั้งแต่ตรวจความสมบูรณ์ |
| CE15 | `[]` | `null` | นิยามทับกันตั้งแต่ตรวจรับ การวิเคราะห์ guard ตอนตรวจนิยามแยกจากการประเมินคำสั่ง |

ข้อเสนอนี้ตรงกับบันทึกของ Teeramet แต่ตัวอย่างดิบยังต่างกัน ดูข้อเปรียบเทียบใน [ชุดทดสอบ](contract.test.mjs) ซึ่งยืนยันความต่างสามจุดอย่างเจาะจง หากปรับต้นฉบับให้ตรงกันแล้วต้องเปลี่ยนข้อทดสอบพร้อมบันทึก commit ใหม่

- ใช้ `[]` เมื่อประเมินแล้วไม่พบรายการ เช่น CE09-MISSING ผ่าน Boolean แล้วจึงพบว่าขาดเวลา ใช้ `null` เมื่อยังไม่ได้ประเมิน เช่น candidateViolations ก่อนคำนวณผลสมมติ คง `proposedReset=[]` เมื่อไม่มีข้อเสนอ ห้ามเปลี่ยนทุกอาร์เรย์ว่างไปเป็น null
- ไม่มีผู้ชนะหลายเส้นให้เก็บ ID ที่เกี่ยวข้องเรียงคงที่และไม่มีเส้นหลัก แยกกรณีเส้นเดียวที่ประเมินแล้วถูกบล็อกซึ่งอาจมี evaluatedTransitionId อยู่ ห้ามสร้าง appliedTransitionId จากค่านี้ล่วงหน้า
- ใช้ ASCII 1–64 ตัวตาม T1 สำหรับ ID ในนิยาม แยกตัวพิมพ์ ชนิดและขอบเขตความซ้ำตามทะเบียน รุ่นเป็นจำนวนเต็ม 1–4294967295 ตรวจคีย์ JSON ซ้ำก่อนสร้าง map ที่ฝั่งรับนิยาม JSON Schema เพียงอย่างเดียวตรวจความซ้ำที่ถูกลบไปแล้วไม่ได้
- Controlled ms ใช้จำนวนเต็ม 0–9007199254740991 ส่วน Live ns ให้เก็บสตริงฐานสิบพร้อมหน่วยและแหล่งเวลา ลบก่อนตัดเศษ ตัวอย่างทั้ง 12 เรื่องเป็น Controlled

## 3. HTTP และประวัติ

[ข้อมูลเสริม](history.json) กับ [ตัวประกอบตัวอย่าง](history.mjs) อ่าน P1 เดิมในหน่วยความจำ คงคำขอ ลำดับ เวลา ผลตอบ สถานะอุปกรณ์ และจำนวนครั้งตามเดิม รวม 6 ไฟล์ 36 exchanges ใช้ `home-history-p1-draft.3` สำหรับห้าชุดทดลองและส่งผ่าน V1-H1 เดิมครบทุกฟิลด์

- จับคู่คำตอบใหม่กับประวัติ 9 คำสั่งด้วย `runId + requestId` เพิ่ม reason, relatedTransitionIds และ diagnostic เหมือนกันทั้งสองที่ ข้อความเป็นตัวอย่างคาดหมาย เมื่อเชื่อมจริงต้องมาจาก Core เก็บ ID หลักกับรายการทั้งหมดแยกกัน คำขอซ้ำอ้างผลเดิมโดยไม่เพิ่มรายการใหม่
- ผูก BASE กับ CE28, CE29, CE31 และ TIME กับ M6 เพื่อระบุนิยามตั้งต้นที่คาดไว้เท่านั้น fault อยู่ใน setup แยกจากนิยาม กำหนด `evidenceKind=expected` และ `governed=false` ส่วน activeEvidence, oracleHash และ traceDigest เป็น null คงชื่อ build ตัวอย่างจาก P1 จึงใช้รับรองการทำงานจริงไม่ได้ โมเดล TIME และ THRESHOLD เป็นร่างทดลองที่แม้เลข revision ตรงกันก็มีแฮชต่างกัน
- คง GET state เดิมสี่ฟิลด์ ใช้ snapshot อ่าน currentRunId พร้อม state การ reset แบบติดตามใช้ expectedRunId กับ resetToken ทั้งคู่และ requireRequestIds=true ค้น token เดิมก่อนตรวจสิทธิ์สร้างรอบใหม่ CE29 ส่ง Z1 ซ้ำได้ createdRunId=R1, currentRunId=R2, isCurrent=false ต้องอ่าน snapshot ของ R2 เพื่อแสดงบ้าน ส่วนคำสั่งตรวจรอบก่อน requestId
- v1 ใช้ version และ transitionId ตามเดิม ห้ามเดา ID ที่ขาดหรือใช้ reset เป็นหลักฐานยืนยันการปิดแอร์ กรณี deny/invalid ห้ามส่งและห้าม reset ส่วน allow ต้องตรวจคำทำนายกับข้อเสนอ reset ก่อนส่งและแยก confirmedReset หลังยืนยันจริง
- HTTP 500 ของ M6 ก่อนส่ง/หลังส่งคง allow และ RESET_DIVERGENCE จำนวนเรียก 0/1 ครั้ง ส่วน CE31 คง allow และ DUPLICATE_EXECUTION จำนวนเรียก 2 ครั้งแม้บิตตรง ทั้งสามกรณีหยุดรอบ คำขอเดิมคืนผลเดิม อันใหม่ในรอบนั้นได้ 409
- `readExamples` แยก observed ตามที่อ่านได้, notRead เมื่อไม่ได้อ่าน, unknown เมื่ออ่านไม่สำเร็จและ stateAfter ไม่ทราบ, notRecorded เมื่อข้อมูลเก่าไม่มีช่องนี้ และ notApplicable สำหรับตัวอย่างเฉพาะคำตัดสิน สองแบบหลังเว้นฟิลด์สถานะ ใช้ป้ายกำกับตอนแสดงหรือส่งออก ห้ามเติมบิต 000 จากค่าว่าง
- ส่งออกเฉพาะข้อมูลประวัติและแหล่งที่มา ไม่รวม resetToken หรือข้อมูลผู้ถือสิทธิ์ รายการคำขอในชุดตัวอย่างทดสอบมี token จำลองแยกจากประวัติ

## 4. วิธีตรวจซ้ำจากราก repo

```sh
node --test docs/experiments/0.3.0/studio/fixtures.test.mjs docs/experiments/0.3.0/j2.test.mjs docs/experiments/0.3.0/studio/draft-3/contract.test.mjs
node docs/experiments/0.3.0/studio/draft-3/history.mjs M6-BEFORE
```

คำสั่งที่สองแสดง JSON ของกรณีที่เลือก เปลี่ยนชื่อเป็น M6-AFTER, CE31, CE28, CE29 หรือ V1-H1 ได้ ตรวจ JSON Schema ด้วย PowerShell 7.4 ขึ้นไป

```powershell
./docs/experiments/0.3.0/studio/draft-3/check-schema.ps1
```

ตรวจในเครื่องด้วย Node.js 24.19.0 ผ่าน 32/32 ข้อ รวมชุดเดิม 13 และ Draft 3 อีก 19 ข้อ PowerShell 7.7.0 ตรวจ schema ผ่าน 12/12 ไฟล์และปฏิเสธข้อมูลที่แก้ให้ผิด 12/12 แบบ ยังไม่ได้รัน HTTP หรืออุปกรณ์จากตัวอย่างนี้

## 5. รายการตรวจรับร่วม

**29 ธันวาคม 2569** ปรับตาม [ผลตรวจของ Teeramet](https://github.com/PavaritPramual/safeflow-studio/pull/33#pullrequestreview-6528578432) เพิ่มการตรวจนโยบายและ caseId ต่อรอบ (J2-01) และผูก diagnostic.code กับ reasonCode พร้อมบังคับ elementId และ relatedPaths เมื่อเส้นทับกัน (J2-02) ตรวจในเครื่องผ่าน 33/33 ชุดตรวจ schema ผ่าน 12 ตัวอย่างและปฏิเสธกรณีผิด 17 แบบ

ชุดทดสอบยอมรับความต่างเดิมเฉพาะ manifest ของ T1 ที่ `4f6623d` เมื่อเปลี่ยน manifest ต้องได้ null ตรงทั้งสามกรณีและข้อมูลเทียบครบ 12 คู่ สำเนาจำลองที่เปลี่ยนสามไฟล์และปรับ checksum ผ่าน 33/33 ผลนี้ยังต้องทวนกับ T1 ที่ Teeramet ส่งจริงก่อนลงผลร่วม

- [ ] ทั้งสองฝ่ายยืนยันความหมาย failedGuardIds ในสามกรณีและระบุฉบับของ T1 ที่ใช้หลังตกลง
- [ ] ยืนยันการเก็บ ID, diagnostic, สถานะอ่านกลับ, ชื่อ DUPLICATE_EXECUTION, การส่งออกและการผูกฉบับจริงก่อนต่อ API
- [ ] ตรวจ [R01–R02](https://github.com/PavaritPramual/safeflow-studio/pull/32#pullrequestreview-6528052097) กับ commit ใหม่ของ Core โดยตรง แยกจากผลผ่านของข้อมูลตัวอย่าง
- [ ] บันทึก commit ทั้งสองฝั่ง ผู้ตรวจ วันที่ และผลที่ยังต่างใน PR ร่วมก่อนปิด J2 แยกการตรวจระบบจริงไว้ที่ J3
