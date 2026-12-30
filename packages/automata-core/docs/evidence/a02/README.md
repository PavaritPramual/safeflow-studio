# J3 · A02 ฝั่ง Automata Core

30 ธันวาคม 2569 · ฐาน `dev 35d7c07` รวม [J2](../../../../../docs/experiments/0.3.0/J2-acceptance.md) แล้ว
ตรวจ [S2](../../../../../docs/test-plan.md) เฉพาะการสร้างค่าใน Rust ด้วยข้อมูลทดลอง การส่งผ่าน HTTP → เว็บ → Export ยังรอ Studio ตรวจบน commit ที่รวมงานแล้ว

## การเรียกจาก API

[Adapter](../../../../../apps/api/src/core_adapter.rs) เรียก `automata_core::decide` ซึ่งเลือก `HOME` และ `POLICY` ใน [engine.rs](../../../src/engine.rs) ใช้ [evidence.rs](../../../src/evidence.rs) กับรอบที่ใช้ตัวประเมินนี้เท่านั้น

```rust
use automata_core::{Issue, evidence::{self, TraceStep}};

fn pilot_evidence(steps: &[TraceStep]) -> Result<(&'static str, String), Issue> {
    let hash = evidence::pilot_semantic_hash()?;
    let digest = evidence::pilot_trace_digest(steps)?;
    Ok((hash, digest))
}
```

- ตรึง `pilot_semantic_hash() -> Result<&'static str, Issue>` เมื่อสร้างรอบ pilot ค่าคงที่ตลอดอายุของโมเดลใน process นี้ เก็บ hash ของรอบนั้นเมื่อส่งออก ห้ามใช้ค่า pilot ของ process ปัจจุบันเติมประวัติเก่าหรือผลจาก `decide_with` ที่รับโมเดลอื่น
- สร้าง `Vec<TraceStep>` จากรายการที่บันทึกแล้วใน snapshot เดียวกันหลังตรวจลำดับ เวลา และข้อมูลของรอบ เรียก `pilot_trace_digest(&steps) -> Result<String, Issue>` ใหม่เมื่อรายการเปลี่ยน การ retry ที่คืนผลเดิมไม่สร้างขั้นใหม่
- ข้อเสนอให้ตกลงร่วมกันคือส่ง `semanticHash` ที่ binding ของรอบที่ติดตาม และ `traceDigest` กับรุ่น `traceSchema` ที่ระดับประวัติรอบ ให้เว็บรักษาค่าที่ได้รับเมื่อเปิดออฟไลน์และส่งออก คง v1 และตัวอย่าง expected ของ J2 ไว้ตามเดิม
- หากไม่ทราบโมเดล ข้อมูลขั้นขาด หรือยังไม่มีหลักฐาน ให้คงสถานะไม่มีค่าตามสัญญาของประวัติ เช่น `traceDigest=null` ใน J2 ห้ามใช้ข้อมูลทำนายแทนข้อมูลจริง อาร์เรย์ว่างใช้ได้เฉพาะเมื่อยืนยันว่ารอบนั้นมีศูนย์ขั้นจริง หาก Rust คืน `Err(Issue)` ให้รายงาน `code`, `path` และ `element_id` ตามที่มี ห้ามใช้ค่าเดิมแทนหรืออ้างว่าผ่านการตรวจ
- ไม่มีการเปลี่ยนสิทธิ์ Active หรือการกำกับ AI ค่าเหล่านี้ใช้เทียบข้อมูลเท่านั้น แยกจาก build, oracleHash และผลทวนสอบ

## semanticHash ของ pilot

Rust อ่านโมเดลและนโยบายเดียวกับ `decide` ตรวจด้วยทะเบียนบ้าน แล้วสร้างนิยาม `safeflow.model/0.3-draft.1` โปรไฟล์ `home-base` ส่งผ่านตัวตรวจและตัวจัดรูปของ [T1](../../../src/home/fixture.rs) ใช้ค่าแฮชที่คำนวณได้จริง เก็บผลใน LazyLock ไม่มีการอ่านไฟล์ T1 ในเส้นทางให้บริการ

| จุดตรวจเทียบกับ [BASE](../../../../../docs/experiments/0.3.0/core/models/BASE.json) | ผล |
| --- | --- |
| รุ่น หน่วย และลำดับ | smart-home@1, ms, integrity → source → boolean → history → clock → postState |
| สถานะและนาฬิกา | 010, 6 locations, acRestMs ไม่มีประวัติเริ่มต้น |
| Binding | window.open/close เป็นเหตุภายนอก คำสั่ง ac.off และ fan.on ผูกกับอุปกรณ์ field และค่าปลายทางตรงกัน |
| เส้นและกฎ | switch-ac-off ปิดแอร์และเสนอ reset acRestMs, switch-fan-on เปิดพัดลม ไม่มี guard ทั้งสองเส้น กฎ window-ac@1 ห้าม windowOpen และ acOn เป็นจริงพร้อมกัน |
| ผลตรวจจริง | ไบต์ canonical เท่ากัน คำตัดสินรวมเหตุผล ID สถานะทำนายและ reset ตรงกัน 16/16 ที่ 50 ms |

ตัด layout และข้อความแสดงผลออก เรียงเฉพาะเซตตามกติกา [HASHES.md](../../../../../docs/experiments/0.3.0/core/HASHES.md) กฎที่รองรับมีเพียงหนึ่งกฎ ชุดเกินหรือขาดถูกปฏิเสธ จึงไม่มีคู่สลับหลายกฎที่ผ่านทะเบียนบ้านรุ่นนี้ หากเพิ่ม guard ในโมเดล Rust โดยไม่มี ID ต้นทางจะได้ `GUARD_IDS_UNAVAILABLE` ใช้นิยามที่เก็บ ID ครบสำหรับรุ่นถัดไป

Studio เก็บสีและธีมในสถานะ UI และสร้าง layout เฉพาะ x/y ก่อนส่งให้ Core ห้ามลบฟิลด์แปลกออกจากนิยามที่นำเข้าเพื่อให้ตรวจผ่าน การส่ง `layout.ac-on.color` โดยตรงยังได้ `UNKNOWN_FIELD` ที่ `/layout/ac-on/color` คง schema เดิม

## ข้อเสนอ traceDigest รุ่น safeflow.home-trace/1

รูปข้อมูลก่อนจัดรูปคือ `{"schema":"safeflow.home-trace/1","semanticHash":"<pilot hash>","entries":[...]}` ดู [steps.json](steps.json) สำหรับ entries แบบจำลองสองขั้น ใช้ `TRACE_SCHEMA` จาก Rust เก็บรุ่นไว้ข้างผลลัพธ์ แฮชทั้งสองชนิดใช้ SHA-256 บน JSON จัดรูปแบบ JCS เฉพาะโดเมนนี้ คีย์และข้อความ ASCII ตัวเลขจำนวนเต็มที่เว็บแทนได้ตรง เรียงคีย์ object ทุกระดับ UTF-8 ไม่มี BOM ช่องว่างคั่น หรือ newline ท้าย แสดงผลเลขฐานสิบหกตัวเล็ก 64 ตัว

| ฟิลด์ที่นำมาคำนวณ | ที่มาและข้อจำกัด |
| --- | --- |
| sequence, evaluatedAt | ลำดับที่บันทึกเริ่มที่ 1 และเวลา ณ จุดประเมินเป็น ms จากต้นรอบ เริ่มที่ 0 |
| stateBefore, stateAfter | Snapshot ของบิต windowOpen, acOn, fanOn เป็น Boolean จากประวัติ |
| action ของเหตุภายนอก | kind=event และ event เป็น window.open หรือ window.close |
| action ของคำสั่ง | kind=command, command เป็น ac.off หรือ fan.on, outcome เป็น allow/deny/invalid, execution เป็น skipped/applied/predictionMismatch และ attemptCount จากหลักฐานการเรียก |

ตัวเลขสูงสุด 9007199254740991 ค่าล้นหรือ sequence เป็นศูนย์ให้ `NUMBER_OUT_OF_RANGE` พร้อมตำแหน่งใน entries โครงสร้าง Rust จำกัดฟิลด์และใช้ enum ห้ามส่งทั้งประวัติมาเป็นอินพุต ตัวอย่าง JSON อาจอ่านด้วย `serde_json::from_slice::<Vec<TraceStep>>` จากไบต์โดยตรงเพื่อจับคีย์ซ้ำ ฟิลด์แปลก และชนิดผิดก่อนเรียกฟังก์ชัน

digest รุ่นนี้ครอบคลุมเฉพาะฟิลด์ในตารางและฉบับนิยาม ตัด runId, requestId, resetToken, ข้อมูลสิทธิ์, build, ข้อความอธิบาย, รายละเอียด guard/transition/reset, เวลาย่อยและรายการ attempts ออก จึงไม่สามารถตรวจการเปลี่ยนเฉพาะข้อมูลเหล่านั้นได้ เก็บและตรวจหลักฐานฉบับเต็มแยกตามเดิม หากต้องครอบคลุมเพิ่มให้เปลี่ยนรุ่น

[ผลที่รันด้วย Rust](result.json) มาจาก [ตัวอย่าง](../../../examples/a02.rs) ใช้ A เปิดหน้าต่างที่ 12 ms และ B ปิดแอร์ที่ 47 ms รัน AB ซ้ำและเรียงคีย์ใหม่ได้ค่าเดิม เมื่อกลับเฉพาะอาร์เรย์เป็น BA โดยคงเลขลำดับ 2,1 และข้อมูลเดิม ได้คนละค่า ทั้งคู่คำนวณสำเร็จที่ชั้น digest เท่านั้น BA ต้องตกเมื่อตรวจลำดับประวัติจริง ห้ามเรียงหรือออกเลขใหม่เพื่อให้ replay ผ่าน

## ตรวจซ้ำจากราก repo

```sh
export T1_DIR="$PWD/docs/experiments/0.3.0/core"
(cd "$T1_DIR" && sha256sum -c SHA256SUMS.txt)
cargo fmt --all -- --check
cargo test --locked -p automata-core --lib --test a02
cargo test --workspace --locked
cargo test --locked -p automata-core --test validation t1_ -- --ignored
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo run --locked -q -p automata-core --example a02 | diff -u packages/automata-core/docs/evidence/a02/result.json -
packages/automata-core/check-isolated.sh
node --test docs/experiments/0.3.0/studio/fixtures.test.mjs docs/experiments/0.3.0/j2.test.mjs docs/experiments/0.3.0/studio/draft-3/contract.test.mjs
```

ผลในเครื่อง Linux ด้วย Rust/Cargo 1.96.0, rustfmt 1.9.0, Clippy 0.1.96 และ Node.js 22.22.1

- [A02](../../../tests/a02.rs) ผ่าน 5 integration และ 2 unit รวมอยู่ในผล workspace แล้ว ตรวจกรณีสลับคีย์ เซต guard และพิกัด ทดสอบเปลี่ยน T หรือ guard ID ทีละจุดได้คนละแฮช ตรวจ reset, initial, binding, predicate, ชุดกฎ, ID/คีย์ซ้ำ, ตัวเลขและฟิลด์ผิดพร้อมตำแหน่ง
- Workspace ผ่าน 90 ตก 0 ข้าม 3 ข้อ ประกอบด้วย Core ผ่าน 55 และ API ผ่าน 35 รัน T1 แยกเพิ่มผ่าน 2/2 ตรวจรายการ 45/45 นิยาม 21/21 และผลคาดหมาย 12 กรณีตามขอบเขตเทสต์เดิม
- fmt, Clippy, ชุด isolated และ diff ของผลตัวอย่างผ่าน ชุด Node ของ J2 ผ่าน 33/33
- เหลือ live_home_scenarios ที่ต้องใช้บริการทดสอบแยกและ PowerShell ตามสคริปต์ของโครงการ เครื่องนี้ไม่มี pwsh การเทียบค่าจาก API จริงกับเว็บและ Export รวมถึงการเปลี่ยนธีมยังรอ Pavarit เชื่อมต่อ ไม่ได้ทดสอบ Active หรือรับรองรุ่น 0.3.0
