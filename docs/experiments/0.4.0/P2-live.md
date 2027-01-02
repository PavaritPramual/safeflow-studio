# P2 Draft 3 · เวลาและลำดับงานของ SafeFlow 0.4.0

2 มกราคม 2570 · ฝั่ง API และ Simulator บนฐาน [J1](j1-acceptance.md) · [แผนงาน](../../superpowers/plans/2027-01-01-safeflow-0.4.0-implementation-14-16.md#work) · [เกณฑ์ CE12](../../test-plan.md#live-cases)

## ขอบเขตที่ทดสอบได้

[Controlled](../../../apps/api/src/home/controlled.rs) ใช้กลุ่มที่ปิดแล้วเท่านั้น ตรวจทั้งกลุ่มก่อนเข้าคิว คง inputIndex ข้ามกลุ่มและจัดลำดับ event ก่อน command ที่เวลาเท่ากัน ส่วนการเล่นประวัติใช้ลำดับเดิมและตรวจทั้งชุดก่อนอ่านรายการแรก ดู [CE07, CE13 และ retry](../../../apps/api/tests/time_evidence.rs)

[Live](../../../apps/api/src/home/live.rs) ใช้เซิร์ฟเวอร์ Axum และ `automata_core::decide_with` จริง ตัวจำลองใช้คำสั่งที่ผ่าน Core แล้วอ่านบิตกลับ ตัวทดสอบกำหนดได้เฉพาะเวลาฝั่งเซิร์ฟเวอร์และจังหวะรอของคำขอ บนสาย HTTP ส่งได้เฉพาะรหัสรอบ รหัสคำขอ และ command หรือ type

รุ่นทดสอบใช้ [TIME revision 2](../0.3.0/core/models/TIME.json) ที่ Core ในสาขานี้รับได้ ตรวจ semanticHash และความถูกต้องของนิยามก่อนเปิดบริการ [การทดสอบ](../../../apps/api/src/home/live/tests.rs) เทียบเนื้อหากับ [T1 revision 3](core/model.json) แบบแยก schemaVersion, profile และ revision ออกแล้วตรวจว่าช่องอื่นตรงกันทั้งหมด เก็บ revision 2 และแฮชของ TIME ในประวัติจริง ไม่มีการอ้างแฮช revision 3 แทน

เฉพาะโปรไฟล์ทดลองในเครื่อง ไม่มีสิทธิ์ Active ผลนี้ยังใช้รับ T2, P3, การส่งออก Digest รุ่นเวลา, การเทียบ XML หรือผล UPPAAL ไม่ได้ ตัวทดสอบไม่สร้าง failedGuardIds จาก reasonCode รอข้อมูลจริงจาก T2

## Draft 3 · ผลตรวจ R07–R08 · 2 มกราคม 2570

**R07 · ตรวจชื่อซ้ำก่อนแปลงข้อมูล** [ตัวอ่าน JSON](../../../apps/api/src/strict_json.rs) อ่านชื่อฟิลด์ที่ถอด Unicode escape แล้วแยกตาม object รวมถึง object ใน array ซ้อนกัน จากนั้นจึงแปลงข้อมูลเป็นชนิดที่ต้องการ [ตัวอ่านชุดทดลอง](../../../apps/api/tests/time_evidence.rs) และ [การทดสอบที่ใช้ Core](../../../apps/api/src/home/live/controlled_tests.rs) ตรวจตั้งแต่ JSON ต้นฉบับของไฟล์ การส่งข้อมูลที่ผ่านตัวอ่านแบบเก็บค่าสุดท้ายมาแล้วทำให้ตรวจชื่อซ้ำย้อนหลังไม่ได้

ทดสอบชื่อซ้ำ 8 กรณีใน Rust รวม ordinal ที่อยู่ในรายการ attempts และทวนตัวตรวจ Node ด้วยชื่อซ้ำ 8 กรณีแยกกัน อีกชุดป้อนค่าเดิมที่เคยหลุดใน Draft 2 โดยใส่ command, inputIndex, atMs และ requestId ที่ขัดกันไว้ก่อนค่าที่ถูกต้อง ตัวอ่านใหม่ปฏิเสธครบ 4 กรณีตั้งแต่ก่อนดึงกลุ่มคำขอ

**R08 · ตรวจหัวประวัติก่อนเล่น** ตาม [สัญญา J1](runtime-contract.md) และ D5-R11 ฟังก์ชัน Rust สำหรับทดสอบออฟไลน์เปลี่ยนเป็น `replay(expected_run_id, batches, history_json, visit)` รับข้อความ JSON ของ object `history` โดยตรงแทนแถวที่แปลงเสร็จแล้ว ตรวจดังนี้

1. ยอมรับเฉพาะ `schema = safeflow.home-trace/0.4-draft.1` ตาม [ตัวอย่าง CE03](j1-examples.json) แยกจากเลข Draft ของงาน P2 และรุ่นของโมเดล ตรวจ mode เป็น controlled, unit เป็น ms และ clockSource เป็น test
2. ตรวจ runId ไม่ว่างและตรงกับรอบที่เลือกและกลุ่มต้นฉบับ ปฏิเสธประวัติว่างเฉพาะการทวนหลักฐาน P2 เพราะไม่มีขั้นให้ตรวจ การสร้างรอบใหม่และการอ่าน snapshot ว่างยังทำได้
3. ตรวจจำนวน ลำดับ เวลาได้รับ เวลาประเมิน รหัสคำขอ ชนิดและเนื้อหาทุกแถวก่อนเริ่มอ่าน ใช้ groupId และ inputIndex จากกลุ่มต้นฉบับที่ปิดแล้วและตรวจเทียบเมื่อประวัติระบุสองช่องนี้ด้วย ไม่มีการจัดเรียงประวัติใหม่

[Regression tests](../../../apps/api/tests/controlled_contract.rs) ตรวจหัวที่ขาด รุ่นเก่า รุ่นที่ไม่รู้จัก เวลาและรหัสที่ขัดกัน รวมถึงข้อมูลผิดที่ท้ายไฟล์ ทวนแยกด้วย CE03 จริงจากชุดตัวอย่าง ได้ 2 รายการตามลำดับ สำเนาผิด 14 แบบถูกปฏิเสธก่อนเรียกผู้รับข้อมูลทุกรายการ ขอบเขตนี้ยังไม่ตรวจผลตัดสินและ Digest ของทั้งไฟล์ และไม่ได้สร้างช่องทางนำเข้าประวัติผ่าน HTTP

**ผลในเครื่อง** Rust 1.96 ผ่าน 125 ข้อทั้งโหมดปกติและเปิดทุก feature อีก 3 ข้อผ่านเมื่อทดสอบแยกด้วย T1 รุ่น 0.3.0 และ API v1 จริง ผ่าน rustfmt, Clippy และ Node 68/68 ทวน CE12-A–D จากนาฬิกาทดสอบ 100 รอบผ่านครบ ทดสอบ HTTP ผิด 22 ครั้งได้ 400 และลองซ้ำด้วยรหัสเดิมที่ถูกต้องได้ผลเดิมโดยไม่เพิ่มรายการ รุ่นปกติปิดเส้นทางทดลองตามเดิม ผลรอจริง 180 วินาทีด้านล่างเป็นของ Draft 2

## Draft 2 · ผลตรวจ R01–R06 · 2 มกราคม 2570

| ข้อ | สิ่งที่เปลี่ยนและผลทดสอบ |
|---|---|
| R01 | [ตัวอ่านคำขอ](../../../apps/api/src/lib.rs) รับ command และ type เป็นสตริงเท่านั้น ทั้ง v1, Live และ Controlled ปฏิเสธค่าที่เป็น object เช่น `{"ac.off":null}` รวมถึงคำขอผิดรูปที่ใช้รหัสของคำขอสำเร็จแล้ว |
| R02 | [replay](../../../apps/api/src/home/controlled.rs) รับ run ID, กลุ่มต้นฉบับและ RecordedStep ตรวจลำดับ เวลา กลุ่ม inputIndex เนื้อหาและรหัสทั้งชุดก่อนเรียกผู้รับข้อมูล ไม่เรียงประวัติใหม่ ทดลองสลับลำดับภายในชนิดเดียวกันและข้ามชนิด ใช้รหัสหรือดัชนีซ้ำ ตัดท้าย เพิ่มแถวและเปลี่ยนข้อมูลท้ายไฟล์ ทุกชุดผิดเรียกผู้รับข้อมูล 0 ครั้ง |
| R03 | [ชุดทดสอบ Controlled](../../../apps/api/tests/controlled_contract.rs) ปฏิเสธ array ที่ใช้แทน Batch, Input หรือ request และชื่อฟิลด์ซ้ำก่อนเข้าคิว |
| R04 | [CE12-B](../../../apps/api/src/home/live/tests.rs) ใช้ TCP สองการเชื่อมต่อ ให้ K1 ถือ lock หลังปิดแอร์ ตรวจว่า K2 รับแล้วและยังเข้าไม่ได้ จากนั้นปล่อย K1 จึงประเมิน K2 ที่ขอบเวลา ส่วนกรณี D ให้เหตุภายนอกได้ lock ก่อน K3 ทวน A–D ครบ 100 รอบด้วยนาฬิกาทดสอบ |
| R05 | [ทดสอบคิวกับ Core และ Simulator](../../../apps/api/src/home/live/controlled_tests.rs) ผ่านเส้นทางประมวลผลเดียวกับ Live โดยแปลง ms ของคิวเป็น ns ภายในตัวทดสอบ ตรวจ CE01–08 ครบ 10 ชุด ตรวจ J1 ที่ขอบเวลาและกรณีเวลาเท่ากัน ทวน retry ระหว่างรอและหลังจบ รวมถึง CE13-A ที่ปฏิเสธ 120 หลังประมวลผล 165 โดยไม่มีรายการเพิ่ม |
| R06 | v1 ตรวจชื่อฟิลด์ซ้ำก่อนสร้างแผนที่ข้อมูล รวมชื่อที่เขียนด้วย Unicode escape ทดสอบ JSON ดิบทั้ง reset, events และ commands ผ่าน HTTP เทียบ Live ปฏิเสธก่อนใช้ token หรือจองรหัส |

ทดสอบโปรแกรมที่คอมไพล์แล้วผ่าน loopback แยกจากชุดทดสอบอัตโนมัติ ส่งข้อมูลผิด 11 ครั้งต่อเส้นทาง ทั้ง v1 และ Live ตอบ 400 ครบ 22 ครั้ง ตรวจว่าคำขอผิดไม่เปลี่ยน snapshot หรือเพิ่มประวัติ ส่งคำขอถูกต้องแล้วลองซ้ำมีประวัติเพียง 1 รายการต่อรอบ รุ่นปกติตอบ 404 เมื่อเรียก snapshot ของ Live

Rust 1.96.1 ผ่าน 121 ข้อทั้งค่าปกติและเมื่อเปิดทุก feature นับชุดเดียวกันครั้งเดียว อีก 3 ข้อที่ปกติข้ามผ่านเมื่อทดสอบแยกด้วยชุด T1 รุ่น 0.3.0 และ HTTP v1 จริง ผ่าน rustfmt และ Clippy ทั้งสองโหมด ส่วน P1/J1 บน Node ผ่าน 68/68

การตรวจ replay ข้างต้นตรวจเฉพาะการจัดคิว ต้องมีกลุ่มต้นฉบับให้เทียบ ข้อมูลอ้างอิงแบบย่อที่มี idle ใน time_evidence.rs ใช้ตรวจความคาดหมายแยกต่างหาก การตรวจผลตัดสินและ Digest ทั้งไฟล์ยังอยู่ในงานถัดไป

## ผลจาก HTTP บน loopback

แต่ละกรณีเปิดพอร์ตชั่วคราวแยกกัน มีการส่ง JSON ผ่าน TCP จริง ใช้นาฬิกาทดสอบในเซิร์ฟเวอร์เดียวกับการประมวลผล Live ค่าในตารางเป็น ms และบิตเรียงหน้าต่าง แอร์ พัดลม

| กรณี | ปิดจริง | รับคำขอเปิด | ประเมินเปิด | พักหลังตัดเศษ | ผลและหลักฐาน |
|---|---:|---:|---:|---:|---|
| CE12-A | 0.9 | 180000.1 | 180000.1 | 179999 | deny คง 000 ลบได้ 179999200000 ns ก่อนตัดเศษ เทียบกับเวลา ms เต็มไม่ได้ |
| CE12-B | 50 | 180049 | 180050 | 180000 | allow ส่ง 1 ครั้ง ได้ 010 ส่ง ID เดิมได้คำตอบเดิม |
| CE12-C | 52 | 180050 | 180050 | 179998 | deny คง 000 ประเมินปิดที่ 50 ยืนยันที่ 55 ทั้งเวลาปิดจริงและ model reset เป็น 52 |
| CE12-D | 50 | 180049 | 180051 | 180001 | window.open ได้ lock ก่อนที่ 180050 เห็น 100 จึง deny ไม่ส่งและไม่ reset |

กรณี D หยุด K3 หลังบันทึกเวลารับและก่อนแย่ง lock ให้ K2 ผ่านอีกการเชื่อมต่อแล้วปล่อย K3 ตรวจลำดับ 1, 2, 3 ตามการประมวลผล เพิ่ม K4 ปิดหน้าต่างแล้วลองซ้ำ K3 ได้ผลเก่าที่ 100 ส่วน snapshot ปัจจุบันเป็น 000 ทวน D แยก 100 รอบหลังเปลี่ยนการรอเป็น async

ตรวจเพิ่มกรณีขาดอีก 1 ns ก่อนครบเวลาและตรงขอบเมื่อเวลาเกินช่วงจำนวนเต็มแม่นยำของ JavaScript, เวลาเปลี่ยนหรืออ่านกลับย้อน, reset token ข้ามรอบ, คำขอซ้ำพร้อมกัน, CE13–14 และการแทรกช่องต้องห้าม โดยแยกสถานะไม่ทราบออกจากเวลา 0

## ผลจากการรอจริง 180 วินาที · Draft 2

วันที่ 2 มกราคม 2570 รัน binary ด้วย feature `p2-live-test` ภายในคอนเทนเนอร์ Rust 1.96.1 และเรียก HTTP ทาง 127.0.0.1 ใช้ clockSource เป็น monotonic ไม่มีการฉีดเวลา ตัวเลขเป็นค่าที่วัดได้ของครั้งนี้ ไม่ใช่ค่าคงที่สำหรับทดสอบซ้ำ

| คำขอ | evaluatedAt (ns) | changedAt (ns) | elapsedNs | ผล | จำนวนส่ง |
|---|---:|---:|---:|---|---:|
| K1 · ac.off | 763058 | 868981 | null | allow 010 → 000 | 1 |
| K2 · ac.on | 1775288 | null | 906307 | deny คง 000 | 0 |
| K3 · ac.on | 180055684197 | 180055821537 | 180054815216 | allow 000 → 010 | 1 |

หลังรอ 180.05 วินาทีส่ง K2 ซ้ำได้คำตอบเดิมทั้งรายการ สถานะยังเป็น 000 จึงส่ง K3 ด้วย ID ใหม่ ผลอ่านเป็น 010 ประวัติมีเพียง 3 รายการตรงกับคำตอบ K1, K2, K3 ตรวจ snapshot ของ v1 ก่อนและหลังแล้วตรงกัน ตัวอย่างนี้แสดงพฤติกรรมก่อนและหลังขอบเวลา ส่วนขอบ 180000 ms พอดีตรวจด้วย CE12-B

## วิธีทำซ้ำ

จากราก repo ใช้ Rust รุ่นเดียวกับ CI (1.96) และ Node 24

```sh
cargo fmt --all -- --check
cargo test --locked -p safeflow-api --lib home::live
cargo test --locked -p safeflow-api --test controlled_contract --test time_evidence
cargo test --workspace --locked
cargo test --workspace --locked --all-features
T1_DIR="$PWD/docs/experiments/0.3.0/core" cargo test --locked -p automata-core --test validation -- --ignored
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
node --test docs/experiments/0.4.0/fixtures.test.mjs docs/experiments/0.4.0/j1.test.mjs
```

สำหรับทดลองด้วยนาฬิกาเครื่อง ให้รัน `cargo run --locked -p safeflow-api --features p2-live-test` จาก checkout เต็มที่มีไฟล์ TIME ใช้ HOST เดิมที่เป็น loopback เช่น 127.0.0.1 โปรแกรมปฏิเสธการเปิดโปรไฟล์นี้บน 0.0.0.0 การคอมไพล์ปกติไม่เปิดเส้นทางทดลองและไม่เปลี่ยนคำสั่งที่ HTTP v1 ยอมรับ

ตัวอย่าง PowerShell ใช้ session ใหม่ของการทดลอง กำหนดเวลาไม่ได้ผ่าน HTTP นาฬิกาใช้ Instant ตลอดรอบ ตัวอย่างรอจริงประมาณ 181 วินาที

```powershell
$root = 'http://127.0.0.1:3000/api/experimental/live'
$current = Invoke-RestMethod "$root/snapshot"
$reset = @{expectedRunId=$current.currentRunId; resetToken=[guid]::NewGuid().ToString(); requireRequestIds=$true}
$session = Invoke-RestMethod "$root/reset" -Method Post -ContentType application/json -Body ($reset | ConvertTo-Json)
if (!$session.isCurrent) { throw 'Run changed' }
function Invoke-LiveHomeCommand($id, $command) {
    $inputBody = @{expectedRunId=$session.createdRunId; requestId=$id; command=$command}
    Invoke-RestMethod "$root/commands" -Method Post -ContentType application/json -Body ($inputBody | ConvertTo-Json)
}
Invoke-LiveHomeCommand K1 ac.off
Invoke-LiveHomeCommand K2 ac.on
Start-Sleep -Seconds 181
Invoke-LiveHomeCommand K2 ac.on
Invoke-LiveHomeCommand K3 ac.on
Invoke-RestMethod "$root/runs/$($session.createdRunId)"
```

ส่งเหตุภายนอกด้วย POST ไปที่ `/api/experimental/live/events` ใช้ `type` แทน `command` เช่น `window.open` เวลาในคำตอบเป็นสตริงฐานสิบหน่วย ns ยกเว้น elapsedMs ที่เป็นจำนวนเต็มสำหรับ Core ให้ตรวจ clockSource และ revision จากประวัติด้วยเสมอ หลังปิดโปรเซสจะไม่มีรอบหรือ token เดิมให้เรียกคืน
