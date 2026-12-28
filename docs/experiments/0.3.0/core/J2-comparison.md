# J2 · เทียบคำตัดสิน Core กับ P1 ร่าง 2

25 ธันวาคม 2569 · Teeramet · ตรวจเฉพาะไฟล์ตัวอย่าง ผลคาดหมายแยกจากผลรันของระบบ

- ฐาน dev ที่ส่งงาน 28 ธันวาคม 2569 `f4189ae2622fbb6b9678587e7e05be2953caf4f0` · [T1 ต้นฉบับ](https://github.com/PavaritPramual/safeflow-studio/commit/754b374f0aeaa760cac544ee95627846c6f711db) `754b374f0aeaa760cac544ee95627846c6f711db` · Git tree `bbcc92265694ac6be53bb269c23e865620e9a8d6`
- [P1 และโจทย์ J2](https://github.com/PavaritPramual/safeflow-studio/blob/9977becf329e28a46a02c81de9e687805a1aab17/docs/experiments/0.3.0/j2-studio.md) `9977becf329e28a46a02c81de9e687805a1aab17`
- 21 นิยาม คาดผ่าน 7 ตก 14 ตรวจ SHA256SUMS.txt ครบ 45 รายการ และจัดรูปจาก 7 นิยามที่คาดผ่านใหม่ตาม [HASHES](HASHES.md) ได้ bytes และแฮชตรงทุกชุด TIME = LAYOUT = REORDER ≠ THRESHOLD และ CE16 = CE16-SWAP ตรวจขอบเขต EFSM → TA, Observer อิสระ และ R ที่ Idle ใน [MAPPING](MAPPING.md)
- P1 มี 6 ไฟล์ รวม 36 exchanges รัน `node --test docs/experiments/0.3.0/studio/fixtures.test.mjs` ที่ commit ข้างต้นด้วย Node v22.22.1 ผ่าน 8/8 ยังไม่ได้ทดสอบ HTTP หรือเว็บจริง
- HOME-030-S1 P* v1.0 เป็นชุดทบทวนร่วม 32 ขั้น มี AI ช่วย คง T_ref = 180000 ms แยกจาก 16 คู่และตัวอย่างนี้ ค่า hash ที่ว่างและ build ตัวอย่างของ P1 ยังใช้ยืนยัน Active ไม่ได้

หา commit ต้นฉบับซ้ำได้ด้วย `git log -1 --format=%P --diff-filter=A -- docs/experiments/0.3.0/core/J2-comparison.md` ที่สาขา T1 ก่อน squash การตรวจ diff ต้นฉบับเตือนช่องว่างท้ายบรรทัด 3 ของ README.md จึงเปลี่ยนเป็นบรรทัดว่างและปรับ checksum เฉพาะ README ในชั้นเปรียบเทียบ คง SHA256SUMS.txt สำหรับไฟล์ T1 เดิม 45 รายการ ไม่รวมบันทึก J2 นี้

## ผลรายกรณี

พบ 1 กรณีตรงในฟิลด์ร่วม 3 กรณีต้องแปลงหรือเทียบได้บางส่วน อีก 8 กรณีขาดตัวอย่างคู่ ฝั่งประวัติยังขาดข้อมูลอธิบายบางฟิลด์แม้ในคู่ที่ตรง เทียบค่าเฉพาะที่มีทั้งสองฝั่ง ตัวเลขบิตย่อ object ของ Boolean ตาม W/A/F เส้นทาง P1 เขียนเป็น `ชื่อไฟล์#JSON Pointer` ภายใต้ studio/ ใช้ index เริ่มที่ 0 ฟิลด์ที่ P1 ไม่มีระบุแยกในตารางถัดไป การตรงกันเฉพาะฟิลด์ไม่ยืนยันว่ารันโมเดลฉบับเดียวกัน

| Case ID | นิยาม · ก่อน / คำสั่ง / ms | P1 | ผล | เหตุผล |
| --- | --- | --- | --- | --- |
| [ALLOW](decisions/ALLOW.json) | BASE · 010 / fan.on / 8 | `ce31-duplicate.json#/exchanges/0/expectedResponse/body` | ต้องแปลง | Core ตรง แต่เวลา 8 กับ 25 และ CE31 ฉีดส่งซ้ำ |
| [BOUNDARY](decisions/BOUNDARY.json) | TIME · 000 / ac.on / 180050 | `m6-after.json#/exchanges/1/expectedResponse/body` | ตรง | ตรงทุกช่องร่วม รวม elapsed 180000 และเวลา 180050 เช่นเดียวกับ m6-before index 1 |
| [RECOVER](decisions/RECOVER.json) | BASE · 110 / ac.off / 47 | `ce28-retry.json#/exchanges/1/expectedResponse/body` | ต้องแปลง | 110 → 100 ตรงกัน แต่เวลา 47 กับ 50 ห้ามใช้เป็น trace เดียวกัน ดู v1-h1 index 2 สำหรับชื่อเดิม |
| [SOURCE](decisions/SOURCE.json) | BASE · 111 / fan.on / 32 | `ce28-retry.json#/exchanges/3/expectedResponse/body` | ต้องแปลง | เหตุผลร่วมเท่านั้น K2 เป็น 100/ac.off ที่ 75 กฎเดิมจึงว่าง ต่างจาก 111/fan.on และยังไม่ได้ตรวจ guard |
| [CE15](decisions/CE15.json) | CE15 · 000 / fan.on / 50 | — | ขาดตัวอย่าง | เส้น W=0 กับ A=0 ทับที่ 000 ปฏิเสธก่อนใช้ หากป้อนตรงได้ invalid |
| [CE16](decisions/CE16.json) | CE16 · 000 / fan.on / 50 | — | ขาดตัวอย่าง | W=1 กับ W=0 AND A=1 ไม่ทับ ที่ 000 ไม่มีผู้ชนะ ได้ deny เดียว ผิดจากเกณฑ์ allow → 001 |
| [CE16-SWAP](decisions/CE16-SWAP.json) | CE16-SWAP · 000 / fan.on / 50 | — | ขาดตัวอย่าง | สลับเส้นแล้วต้องคง ID ที่เกี่ยวข้องเรียงเดิม ไม่มี primary เช่นเดียวกับ CE16 |
| [CE09-MISSING](decisions/CE09-MISSING.json) | TIME · 000 / ac.on / 50 | — | ขาดตัวอย่าง | Boolean ผ่านแล้วขาด clock ที่จำเป็น |
| [CE09-W](decisions/CE09-W.json) | TIME · 100 / ac.on / 50 | — | ขาดตัวอย่าง | หน้าต่างเปิด หยุดก่อนอ่าน clock |
| [CE10](decisions/CE10.json) | TIME · 100 / ac.on / 50 | — | ขาดตัวอย่าง | elapsed 51 > now 50 ผิดก่อนตรวจ W |
| [POST](decisions/POST.json) | BASE · 110 / fan.on / 29 | — | ขาดตัวอย่าง | 110 → 111 ยังละเมิด window-ac ห้ามใช้ผลสมมติ |
| [THRESHOLD](decisions/THRESHOLD.json) | THRESHOLD · 000 / ac.on / 180050 | — | ขาดตัวอย่าง | T ผู้สมัคร 180001 ทำให้ปฏิเสธผิด ต่างจาก BOUNDARY แม้ input ตรงกัน |

## ค่าที่คาดจาก T1 และฟิลด์ปลายทาง

หัวคอลัมน์ต่อท้าย `/expectedCore/` ในไฟล์ decisions ของแต่ละ case และต่อท้าย pointer ของ body ข้างบนเมื่อ P1 มีฟิลด์นั้น เช่น `/expectedCore/outcome` เทียบ `/exchanges/1/expectedResponse/body/outcome` สำหรับ RECOVER รหัสทั้งหมดเป็น string รายการ ID เป็น array ของ string ส่วน null แยกชนิดออกมาต่างหาก

| Case ID | outcome | reasonCode | evaluatedTransitionId | predictedState | proposedReset |
| --- | --- | --- | --- | --- | --- |
| ALLOW | `"allow"` | `"TRANSITION_ALLOWED"` | `"switch-fan-on"` | `011` | `[]` |
| BOUNDARY | `"allow"` | `"TRANSITION_ALLOWED"` | `"switch-ac-on"` | `010` | `[]` |
| RECOVER | `"allow"` | `"RECOVERY_ALLOWED"` | `"switch-ac-off"` | `100` | `["acRestMs"]` |
| SOURCE | `"deny"` | `"NO_ENABLED_TRANSITION"` | `null` | `null` | `[]` |
| CE15 | `"invalid"` | `"AMBIGUOUS_TRANSITION"` | `null` | `null` | `[]` |
| CE16 | `"deny"` | `"GUARD_NOT_SATISFIED"` | `null` | `null` | `[]` |
| CE16-SWAP | `"deny"` | `"GUARD_NOT_SATISFIED"` | `null` | `null` | `[]` |
| CE09-MISSING | `"invalid"` | `"INVALID_CLOCK"` | `"switch-ac-on"` | `null` | `[]` |
| CE09-W | `"deny"` | `"GUARD_NOT_SATISFIED"` | `"switch-ac-on"` | `null` | `[]` |
| CE10 | `"invalid"` | `"INVALID_CLOCK"` | `null` | `null` | `[]` |
| POST | `"deny"` | `"POST_STATE_VIOLATION"` | `"switch-fan-on"` | `null` | `[]` |
| THRESHOLD | `"deny"` | `"GUARD_NOT_SATISFIED"` | `"switch-ac-on"` | `null` | `[]` |

| Case ID | relatedTransitionIds | failedGuardIds | violatedBefore | relatedRuleIds | candidateViolations |
| --- | --- | --- | --- | --- | --- |
| ALLOW | `["switch-fan-on"]` | `[]` | `[]` | `[]` | `[]` |
| BOUNDARY | `["switch-ac-on"]` | `[]` | `[]` | `[]` | `[]` |
| RECOVER | `["switch-ac-off"]` | `[]` | `["window-ac"]` | `["window-ac"]` | `[]` |
| SOURCE | `[]` | `[]` | `["window-ac"]` | `["window-ac"]` | `null` |
| CE15 | `["fan-a","fan-b"]` | `[]` | `null` | `[]` | `null` |
| CE16 | `["fan-a","fan-b"]` | `["a1","w1"]` | `[]` | `[]` | `null` |
| CE16-SWAP | `["fan-a","fan-b"]` | `["a1","w1"]` | `[]` | `[]` | `null` |
| CE09-MISSING | `["switch-ac-on"]` | `[]` | `[]` | `[]` | `null` |
| CE09-W | `["switch-ac-on"]` | `["w-closed"]` | `[]` | `[]` | `null` |
| CE10 | `[]` | `[]` | `null` | `[]` | `null` |
| POST | `["switch-fan-on"]` | `[]` | `["window-ac"]` | `["window-ac"]` | `["window-ac"]` |
| THRESHOLD | `["switch-ac-on"]` | `["rest-ready"]` | `[]` | `[]` | `null` |

| T1 JSON Pointer | ชนิด | P1 ใน body · ผลและวิธีใช้ |
| --- | --- | --- |
| `/input/state`, `/input/command`, `/input/nowMs`, `/input/clocks` | object, string, integer, object ของ elapsed ms | ต้องแปลงเป็น stateBefore, command, evaluatedAt, clocks ยึด snapshot พร้อมเวลาประเมินใน lock |
| `/expectedCore/outcome`, `/expectedCore/reasonCode` | string | ตรงเมื่อมีคู่ ใช้ชื่อเดิม คงผล Core แม้ HTTP 500 |
| `/expectedCore/reason`, `/expectedCore/relatedTransitionIds` | string, string[] | ขาดตัวอย่างในประวัติใหม่ เก็บข้อความและรายการแยกจาก ID หลัก v1 มี reason ภาษาอังกฤษ |
| `/expectedCore/evaluatedTransitionId` | string หรือ null | ตรงในร่าง 2 ต้องแปลง transitionId ใน v1 โดยดูขั้นประเมิน ห้ามใช้แทน appliedTransitionId |
| `/expectedCore/failedGuardIds`, `/expectedCore/violatedBefore`, `/expectedCore/relatedRuleIds`, `/expectedCore/candidateViolations` | string[] หรือ null ตามขั้น | ต้องแปลงตาม C06 ใช้ชื่อเดิมและรักษาลำดับ ดูข้อแตกต่างด้านล่าง |
| `/expectedCore/predictedState` | object หรือ null | ตรง คำทำนายมีเฉพาะ allow ห้ามแทน observedState |
| `/expectedCore/proposedReset` | string[] | ตรงในร่าง 2 แยกจาก confirmedReset ส่วน v1 reset ต้องแปลตามที่มา |
| `/expectedCore/diagnostic` | object เมื่อมีข้อผิดพลาด | ขาดตัวอย่าง CE09-MISSING และ CE10 ใช้ code INVALID_CLOCK, path /input/clocks/acRestMs ส่วน CE15 ใช้ AMBIGUOUS_TRANSITION ที่ /definition/transitions/2/guard, elementId fan-b, relatedPaths ["/definition/transitions/1/guard"] |

### จุดที่ต้องแปลงก่อนตรึง J2

- SOURCE ใน T1 ให้ failedGuardIds=[] แต่ CE28 K2 ให้ null เมื่อไม่มี source ให้ใช้ null เพราะยังไม่ตรวจ guard เช่นเดียวกับ CE10 และ CE15 ที่หยุดตั้งแต่ตรวจความสมบูรณ์ แยกจาก [] เมื่อผ่านการตรวจแล้ว ไม่แปลงทุก [] เป็น null เช่น proposedReset=[] คือไม่เสนอ reset คง violatedBefore และ relatedRuleIds ของ SOURCE เป็น ["window-ac"] ตามสถานะ 111 ของตัวเอง
- ผล Rust ที่ฐาน dev มี reason_code, reason, transition_id, rule_id, violated_rule_ids, next_state และ reset ดู packages/automata-core/src/decision.rs ยังไม่มีชุด ID ของ guard/ทุกเส้นหรือสถานะว่าประเมินขั้นใดแล้ว จึงสร้างผลวินิจฉัยร่างทั้งหมดจาก v1 โดยตรงไม่ได้ ต้องเก็บที่จุดประเมินก่อนแปลง เข้าใจตรงกันเรื่อง outcome() และแยกหลักฐาน Runtime
- P1 มี notRead (ไม่ได้อ่าน) พร้อม observedState=null ส่วนอ่านไม่ได้ (Unknown), ประวัติเก่าไม่บันทึก (Not recorded) และไม่เกี่ยวข้อง (Not applicable) ยังขาดคู่ตัวอย่าง ให้เก็บสถานะกำกับแต่ละแบบ ห้ามเติม 000
- Controlled ใช้ ms จำนวนเต็ม 0 ถึง 9007199254740991 ตรวจช่วงเครื่องมือแยก Live เก็บ ns ดิบเป็นสตริงฐานสิบ ลบก่อนตัดเศษ แยก receivedAt, evaluatedAt, changedAt, observedAt ยังไม่มีคู่ Live
- CE26 สลับ event กับ binding และ CE27 เปลี่ยน predicate โดยคง revision ต้องตกก่อนเรียก Core อ้าง cases.json และ reference.json ส่วน CE16 เป็นข้อผิดเชิงนโยบายแม้ผ่าน determinism

### คำอธิบายตาม /expectedCore/reason

ชนิด string ทุกแถว คงข้อความต้นทางไว้เพื่อเทียบคำอธิบาย แยกจาก reasonCode ที่ใช้ตรวจพฤติกรรม ฝั่ง P1 ร่าง 2 ยังไม่มี reason ใน body ที่นำมาเทียบ

| Case ID | ข้อความที่คาด |
| --- | --- |
| ALLOW | พัดลมปิดอยู่ เปิดได้โดยไม่ละเมิด window-ac |
| BOUNDARY | หน้าต่างปิด พักครบ 180000 ms |
| CE09-MISSING | ต้องใช้เวลาพักแต่ขาดค่า |
| CE09-W | หน้าต่างเปิดจึงไม่ต้องอ่านเวลา |
| CE10 | elapsed มากกว่า nowMs จึงผิดก่อนประเมินหน้าต่าง |
| CE15 | ตัวอย่างป้อนนิยามผิดโดยตรง เส้น fan-a กับ fan-b เปิดได้พร้อมกัน |
| CE16-SWAP | ไม่มีเส้นที่ผ่านครบทั้งชุด ไม่ระบุผู้ชนะ |
| CE16 | ไม่มีเส้นที่ผ่านครบทั้งชุด ไม่ระบุผู้ชนะ |
| POST | ผลสมมติ 111 ยังผิด window-ac จึงห้ามใช้ผล |
| RECOVER | ปิดแอร์แล้วแก้ window-ac ครบในก้าวเดียว |
| SOURCE | พัดลมเปิดอยู่แล้ว ตรวจ source ก่อนข้อห้าม |
| THRESHOLD | T ผู้สมัคร 180001 ms สูงกว่า T_ref อยู่ 1 ms |

## หลักฐาน Runtime ที่ Core ยืนยันเองไม่ได้

ต่อชื่อฟิลด์จาก body เดียวกัน appliedTransitionId เป็น string หรือ null, confirmedReset เป็น string[], attemptCount เป็น integer, resetConsistency เป็น boolean และคู่เวลาใน clockAfter คือ lastOffObservedMs / modelResetAtMs (integer ms หรือ null)

| P1 body | evaluated / applied | proposed / confirmed | execution · ครั้ง · อ่าน · หลัง | ปิด / reset | resetConsistency · failureReason |
| --- | --- | --- | --- | --- | --- |
| `m6-before.json#/exchanges/2/expectedResponse/body` | "switch-ac-off" / null | [] / [] | skipped · 0 · notRead null · 010 | 50 / 50 | false · RESET_DIVERGENCE |
| `m6-after.json#/exchanges/2/expectedResponse/body` | "switch-ac-off" / "switch-ac-off" | ["acRestMs"] / [] | applied · 1 · observed 000 · 000 | 180100 / 50 | false · RESET_DIVERGENCE |
| `ce31-duplicate.json#/exchanges/0/expectedResponse/body` | "switch-fan-on" / "switch-fan-on" | [] / [] | applied · 2 · observed 011 · 011 | null / null | true · DUPLICATE_EXECUTION |

ทั้งสามกรณีคง allow, HTTP 500 และ halted ตัวอย่าง M6 ทั้งสองเกิดที่ 180100 ms ก่อนส่งยังไม่ได้อ่าน หลังส่งปิดจริงแล้วแม้ reset ผิด CE31 ส่งสองครั้งแม้บิตตรง ให้แยกจาก HTTP retry ที่ต้องคืนผลเดิมโดยไม่เพิ่ม sequence หรือ attemptCount ห้าม retry อัตโนมัติ T1 ไม่มีการฉีด M6 หรือ CE31 รูปแบบ Runtime โดยตรง

CE29 เป็นงาน API ใช้ token เดิมเนื้อหาตรงคืนผลเดิมก่อนตรวจรอบและ build ใหม่ แยก createdRunId ออกจาก currentRunId สำหรับ token ใหม่ตรวจรอบก่อนสิทธิ์และ build จริง ส่วน command/event ตรวจรอบก่อน requestId รักษา GET state เดิม แยก snapshot และห้าม reset แบบ legacy ข้ามรอบเก็บหลักฐาน

ขอให้ตรวจจุดแปลงและเติมคู่ที่ขาดในงานร่วมก่อนตรึง J2 เอกสารนี้ไม่เปลี่ยน schema หรืออ้างผลผ่านของระบบจริง
