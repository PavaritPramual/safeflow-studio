# T1 · ตัวอย่างฝั่ง Automata Core สำหรับ J2

**SafeFlow Studio 0.3.0 · ร่าง 1 · 25 ธันวาคม 2569**  
อ้างอิง [แผน 07 ข้อ T1 และ J2](https://github.com/PavaritPramual/safeflow-studio/blob/6c876d29a8f210ba37f0873b64bbb403b720227a/docs/superpowers/plans/2026-12-25-safeflow-0.3.0-implementation.md) และ [HOME-030-S1 ฉบับ 1](https://github.com/PavaritPramual/safeflow-studio/blob/d9b8d0fec933a652ddd255e352a03d28459940dc/docs/experiments/home-0.3.0-policy.md)

ชุดนี้เสนอรูปข้อมูลให้ Pavarit เทียบกับ P1 ก่อนเขียนส่วนที่ใช้ร่วมกัน มีนิยามดิบ 21 ชุด ผล Core ที่คาด 12 ชุด และข้อมูลสำหรับตรวจแฮช 7 ชุด สถานะของการตรวจด้วย Rust, API, Studio และ verifyta คือ **ยังไม่รัน** การตรวจไฟล์ไม่ให้สิทธิ์ Active และไม่มีการยืนยัน P* ในชุดนี้

## เริ่มตรวจร่วมกัน

1. เปิด [BASE](models/BASE.json) กับ [ทะเบียนอ้างอิง](reference.json) เทียบ initial อุปกรณ์ คำสั่งและชุดกฎกับทะเบียนที่ Studio จะส่ง ทะเบียนในชุดนี้ใช้ประกอบการหารือเท่านั้น ต้องรับทะเบียนจริงจากฝั่ง Adapter แยกจากโมเดลผู้สมัคร
2. ลองอ่าน [RECOVER](decisions/RECOVER.json), [POST](decisions/POST.json), [CE15](decisions/CE15.json) และ [CE16](decisions/CE16.json) ให้เห็น allow, deny และ invalid โดยไม่ต้องเปิดเว็บจริง สังเกตว่า CE15 และ CE16 มีที่มาของผลต่างกัน
3. ใช้ [cases.json](cases.json) เป็นดัชนี path ทั้งหมดอ้างจากโฟลเดอร์นี้ อ่าน [วิธีเทียบแฮช](HASHES.md) และ [ตารางการแปลง](MAPPING.md) ก่อนตกลง J2

## ขอบเขตนิยามที่เสนอ

- รุ่น `safeflow.model/0.3-draft.1` มี `definition` และ `layout` เท่านั้น ให้โหลดตาม schema ที่ตรงรุ่น ปฏิเสธคีย์ซ้ำก่อนแปลงเป็น map และปฏิเสธฟิลด์แปลก ใช้ `model.id` กับ `revision` ควบคู่เนื้อหาในการตรึงฉบับ แยก ID ตัวอย่างออกในดัชนี
- W/A/F เริ่ม 010 ที่ 0 ms ธงประวัติเป็น false ทั้งสองสาย `home-base` มี ac.off และ fan.on ส่วน `home-timed-fixture` เพิ่ม ac.on เพื่อเตรียม 0.4.0 เท่านั้น window.open/close เป็น external อัปเดต W ได้แม้ทำให้ผิดกฎ รายงานซ้ำให้เก็บ no-change และไม่ต้องมีเส้น command
- ชื่อฟิลด์ Boolean ใน initial ต้องตรงทะเบียน แต่ละ field มีสอง location ที่ค่าต่างกัน ตรวจว่า binding ของทุกเส้นตรงกับทะเบียนและเปลี่ยนบิตเป้าหมายเดียว อุปกรณ์และ event ที่อนุญาตต้องมาจาก Backend กฎที่เปิดใช้ต้องตรงทั้งเซต ID, revision และ predicate ของ window-ac
- ID เสนอ ASCII แบบ case-sensitive ไม่ตัดช่องว่าง ยอมรับอักษรนำตามด้วยอักษร ตัวเลข จุด ขีดกลางหรือขีดล่าง ยาว 1–64 ตัว ไม่ซ้ำภายในชนิด โดย guard ID ไม่ซ้ำข้ามเส้น หน่วยและลำดับใน decisionOrder มีผลต่อความหมาย รุ่น revision อยู่ในช่วง 1–4294967295
- เลขเวลาที่ส่งข้าม Rust และเว็บแบบจำนวนเต็มใช้ 0–9007199254740991 ms ตรวจโดเมนก่อนแปลงทุกครั้ง ขอบเขตตัวแปลงต้องตรวจแยกตามเครื่องมือ Live ใช้ค่า ns ดิบแบบสตริงฐานสิบ บันทึกหน่วยและแหล่งเวลา ลบก่อนตัดเศษ ไม่ปัดเพื่อจับคู่ XML
- `validation=pass` หมายถึงคาดว่าผ่านการตรวจนิยามในโปรไฟล์ตัวอย่าง ยังต้องประเมินเทียบกับนโยบายและผูกสิทธิ์ก่อนใช้จริง กรณีผิดหลายจุดให้ยึดข้อผิดหลักของกรณีนี้เป็นขั้นต่ำ รายงาน path กลับไปยัง JSON ดิบด้วย JSON Pointer ตามดัชนีเริ่มจาก 0

## นิยามและตำแหน่งที่ต้องตรวจ

| กรณี | เป้าหมาย | ผลคาดหมาย | จุดตรวจในไฟล์ดิบ |
|---|---|---|---|
| [BASE](models/BASE.json) | บ้าน 010 สำหรับสองคำสั่งฐานและสองเหตุหน้าต่าง | `pass` | – |
| [TIME](models/TIME.json) | ตัวอย่างเวลา T=180000 สำหรับตรวจรูปข้อมูลเท่านั้น | `pass` | – |
| [LAYOUT](models/LAYOUT.json) | เลื่อนกล่องเดียว ความหมายตรง TIME | `pass` | – |
| [REORDER](models/REORDER.json) | สลับคีย์และรายการที่เป็นเซต ความหมายตรง TIME | `pass` | – |
| [THRESHOLD](models/THRESHOLD.json) | เปลี่ยน T เท่านั้นในร่างแยก ยังไม่ลงทะเบียนฉบับ ตรวจเทียบ P* ที่ 180000 ต้องพบ false denial | `pass` | – |
| [CE15](models/CE15.json) | 000 ทำให้ผ่านทั้งสองเส้น ห้ามโหลด | `AMBIGUOUS_TRANSITION` | ‘/definition/transitions/2/guard’, ‘/definition/transitions/1/guard’ |
| [CE16](models/CE16.json) | W=1 กับ W=0 ∧ A=1 ไม่ทับกัน แต่ 000 ถูกปฏิเสธผิดตามนโยบาย | `pass` | – |
| [CE16-SWAP](models/CE16-SWAP.json) | สลับเส้นแล้ว hash และผลตัดสินตรง CE16 | `pass` | – |
| [INIT](models/INIT.json) | initial ไม่ตรงทะเบียนบ้าน | `INITIAL_MISMATCH` | ‘/definition/initial/acOn’ |
| [NO-EDGE](models/NO-EDGE.json) | ประกาศ fan.on แต่ไม่มีเส้น | `COMMAND_WITHOUT_TRANSITION` | ‘/definition/bindings/3/id’ |
| [FIELD](models/FIELD.json) | ปลายทางคนละ field กับต้นทาง | `SOURCE_TARGET_MISMATCH` | ‘/definition/transitions/1/targetId’ |
| [UPDATE](models/UPDATE.json) | เขียนบิตแอร์เพิ่มในคำสั่งพัดลม | `MULTI_FIELD_UPDATE` | ‘/definition/transitions/1/update’ |
| [GUARD](models/GUARD.json) | guard บังคับพัดลมเปิดขัด source ปิด | `CONTRADICTORY_GUARD` | ‘/definition/transitions/1/guard’ |
| [CLOCK](models/CLOCK.json) | อ้าง clock ที่ไม่ประกาศ | `INVALID_CLOCK` | ‘/definition/transitions/0/reset’ |
| [RESET](models/RESET.json) | reset นาฬิกาซ้ำ | `DUPLICATE_RESET` | ‘/definition/transitions/0/reset’ |
| [CE26](models/CE26.json) | สลับชื่อคำสั่งปิดแอร์และเปิดพัดลม | `BINDING_MISMATCH` | ‘/definition/transitions/0/event’, ‘/definition/transitions/1/event’ |
| [CE27](models/CE27.json) | คงรหัสและ revision ของกฎแต่เปลี่ยน predicate | `RULE_CONTENT_MISMATCH` | ‘/definition/rules/0/forbidden/acOn’ |
| [ID](models/ID.json) | รหัสเส้นซ้ำ | `DUPLICATE_ID` | ‘/definition/transitions/1/id’ |
| [EXTRA](models/EXTRA.json) | ฟิลด์แปลกในนิยาม | `UNKNOWN_FIELD` | ‘/definition/unexpected’ |
| [RANGE](models/RANGE.json) | revision เกิน u32 | `NUMBER_OUT_OF_RANGE` | ‘/definition/model/revision’ |
| [KEY](models/KEY.json) | คีย์ซ้ำ ต้องปฏิเสธก่อนสร้าง map | `DUPLICATE_KEY` | ‘/definition/initial/acOn’ |

**CE15** ที่ 000 สถานะต้นทางของ fan.on เป็นจริงทั้งสองเส้น W=0 และ A=0 เป็นจริงพร้อมกันได้ ตรวจพบตั้งแต่ validation ห้ามส่งต่อไปประมวลผลหรือสร้าง XML กรณีส่งเข้า Core โดยตรงในชุดทดสอบจึงคาด invalid เพียงครั้งเดียว

**CE16** ที่ 000 เส้นแรกต้องการ W=1 จึงตก ส่วนอีกเส้นต้องการ W=0 และ A=1 จึงตกที่ A ไม่มีทางผ่านพร้อมกัน แต่ก็ไม่มีผู้ชนะในภาพนี้ ตอบ deny หนึ่งครั้งโดยไม่เลือก primary transition ขณะที่นโยบายให้เปิดพัดลมไป 001 จึงเป็น false denial สลับลำดับเส้นต้องได้ผลเดิมทั้ง reasonCode และรายการ ID

## ตัวอย่างผลที่ Core ควรส่งกลับ

| ไฟล์ | ภาพก่อน / คำสั่ง | ผล | เหตุผลหลัก |
|---|---|---|---|
| [ALLOW](decisions/ALLOW.json) | 010 / `fan.on` | allow | `TRANSITION_ALLOWED` |
| [BOUNDARY](decisions/BOUNDARY.json) | 000 / `ac.on` | allow | `TRANSITION_ALLOWED` |
| [CE09-MISSING](decisions/CE09-MISSING.json) | 000 / `ac.on` | invalid | `INVALID_CLOCK` |
| [CE09-W](decisions/CE09-W.json) | 100 / `ac.on` | deny | `GUARD_NOT_SATISFIED` |
| [CE10](decisions/CE10.json) | 100 / `ac.on` | invalid | `INVALID_CLOCK` |
| [CE15](decisions/CE15.json) | 000 / `fan.on` | invalid | `AMBIGUOUS_TRANSITION` |
| [CE16-SWAP](decisions/CE16-SWAP.json) | 000 / `fan.on` | deny | `GUARD_NOT_SATISFIED` |
| [CE16](decisions/CE16.json) | 000 / `fan.on` | deny | `GUARD_NOT_SATISFIED` |
| [POST](decisions/POST.json) | 110 / `fan.on` | deny | `POST_STATE_VIOLATION` |
| [RECOVER](decisions/RECOVER.json) | 110 / `ac.off` | allow | `RECOVERY_ALLOWED` |
| [SOURCE](decisions/SOURCE.json) | 111 / `fan.on` | deny | `NO_ENABLED_TRANSITION` |
| [THRESHOLD](decisions/THRESHOLD.json) | 000 / `ac.on` | deny | `GUARD_NOT_SATISFIED` |

### จุดเชื่อมกับ P1 ที่ต้องตกลง

- แต่ละไฟล์ใน decisions เป็นกรณีสังเคราะห์แยกกัน รวมถึงกรณีที่ป้อนสถานะโดยตรง ให้ดึง `definitionCaseId` จาก cases.json คู่กับ input แล้วอ่านเฉพาะ expectedCore เป็นผล Core ฟิลด์ policyComparison เป็นผลเทียบกับนโยบายต่างหาก ไม่ส่งให้ evaluator
- `clocks.acRestMs` คือ elapsed ของโมเดล ณ การประเมิน ตัวอย่างปกติมีเวลาปิดและ reset ตรงกัน การไม่มีคีย์หมายถึงไม่มี elapsed ให้ใช้ ห้ามเติม 0 รับประกันความสอดคล้องสองสายที่ Runtime ก่อนนำไปใช้ กรณี CE09 และ CE10 ทดสอบการส่งข้อมูลขาดและผิดเข้า Core โดยตรง
- `candidateViolations=null` คือไม่ได้คำนวณผลสมมติ ส่วน [] คือประเมินแล้วไม่ผิด `violatedBefore=null` คือจบก่อนตรวจสถานะ ห้ามตีความ null เป็นชุดว่าง รายการที่ไม่มี ID ที่เกี่ยวข้องใช้ [] และ evaluatedTransitionId เป็น null เมื่อไม่มีเส้นหลัก
- proposedReset กับ predictedState เป็นข้อเสนอของ Core เก็บ predictedState เฉพาะ allow ส่วน deny/invalid ใช้ null กับ proposedReset=[] ห้ามส่งคำสั่งหรือ reset ให้ Simulator ยืนยันผลและ Runtime บันทึก confirmedReset, appliedTransitionId, attemptCount และ execution แยกจาก Core
- เสนอให้ Adapter คงฟิลด์ v1 nextState, transitionId, violatedRuleIds, reset ตามชนิดเดิม แล้วแปลงเป็น predictedState, evaluatedTransitionId, violatedBefore, proposedReset ในหลักฐานใหม่ตามความหมายเมื่อมีข้อมูล ห้ามอนุมาน applied จาก transitionId หรือเติมรายการว่างแทนข้อมูลเก่าที่ไม่เคยบันทึก เสนอแยก Not read, Unknown, Not recorded และ Not applicable ด้วยสถานะกำกับ
- reasonCode ใน decisions ยึดรหัสที่มีใน Rust 0.2.0 ข้อความภาษาไทยเป็นคำอธิบายสำหรับทบทวน ไม่ใช้เทียบข้อความ UI รหัส validation ใน cases.json ที่เพิ่มจากเดิมเป็นข้อเสนอสำหรับ J2 ต้องตกลงก่อนเชื่อม ห้ามใช้ HTTP 500 แทนเหตุผลของ Core โดยเฉพาะ M6 และ CE31 ที่ decision เดิมยังเป็น allow

## ขอบเขตการตรวจรับ

| ช่วง | หลักฐานที่ต้องมีเพิ่ม |
|---|---|
| S1–S2 / T2 | รัน validator และ canonicalizer ของ Rust จริง ตรวจ input ดิบและ path รวมตัวอย่างที่ตั้งใจทำผิด |
| S3 / T3 | รันตาราง 16 คู่แยกจาก CE16 คาด allow 7 deny 9 ไม่นำตัวอย่างชุดนี้ไปรวมเป็นจำนวนโจทย์อิสระ |
| S7 / T3 | ตรวจสิทธิ์และรุ่น verifyta รันโมเดลเล็กที่ทราบคำตอบทั้งจริงและเท็จ ตรวจรายงานสูตรหาย บันทึกผลดิบและ options แยกจากผลบ้าน |
| 0.4.0 | ตรวจ ac.on บนระบบทดลอง การสร้าง XML บ้าน Observer และ trace จริง |
