# P2 · เวลาและลำดับงานของ SafeFlow 0.4.0

2 มกราคม 2570 · ฝั่ง API และ Simulator บนฐาน [J1](j1-acceptance.md) · [แผนงาน](../../superpowers/plans/2027-01-01-safeflow-0.4.0-implementation-14-16.md#work) · [เกณฑ์ CE12](../../test-plan.md#live-cases)

## ขอบเขตที่ทดสอบได้

[Controlled](../../../apps/api/src/home/controlled.rs) ใช้กลุ่มที่ปิดแล้วเท่านั้น ตรวจทั้งกลุ่มก่อนเข้าคิว คง inputIndex ข้ามกลุ่มและจัดลำดับ event ก่อน command ที่เวลาเท่ากัน ส่วนการเล่นประวัติใช้ลำดับเดิมและตรวจทั้งชุดก่อนอ่านรายการแรก ดู [CE07, CE13 และ retry](../../../apps/api/tests/time_evidence.rs)

[Live](../../../apps/api/src/home/live.rs) ใช้เซิร์ฟเวอร์ Axum และ `automata_core::decide_with` จริง ตัวจำลองใช้คำสั่งที่ผ่าน Core แล้วอ่านบิตกลับ ตัวทดสอบกำหนดได้เฉพาะเวลาฝั่งเซิร์ฟเวอร์และจังหวะรอของคำขอ บนสาย HTTP ส่งได้เฉพาะรหัสรอบ รหัสคำขอ และ command หรือ type

รุ่นทดสอบใช้ [TIME revision 2](../0.3.0/core/models/TIME.json) ที่ Core ในสาขานี้รับได้ ตรวจ semanticHash และความถูกต้องของนิยามก่อนเปิดบริการ [การทดสอบ](../../../apps/api/src/home/live/tests.rs) เทียบเนื้อหากับ [T1 revision 3](core/model.json) แบบแยก schemaVersion, profile และ revision ออกแล้วตรวจว่าช่องอื่นตรงกันทั้งหมด เก็บ revision 2 และแฮชของ TIME ในประวัติจริง ไม่มีการอ้างแฮช revision 3 แทน

เฉพาะโปรไฟล์ทดลองในเครื่อง ไม่มีสิทธิ์ Active ผลนี้ยังใช้รับ T2, P3, การส่งออก Digest รุ่นเวลา, การเทียบ XML หรือผล UPPAAL ไม่ได้ ตัวทดสอบไม่สร้าง failedGuardIds จาก reasonCode รอข้อมูลจริงจาก T2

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

## ผลจากการรอจริง 180 วินาที

วันที่ 2 มกราคม 2570 รัน binary ด้วย feature `p2-live-test` ภายในคอนเทนเนอร์ Rust 1.96.1 และเรียก HTTP ทาง 127.0.0.1 ใช้ clockSource เป็น monotonic ไม่มีการฉีดเวลา ตัวเลขเป็นค่าที่วัดได้ของครั้งนี้ ไม่ใช่ค่าคงที่สำหรับทดสอบซ้ำ

| คำขอ | evaluatedAt (ns) | changedAt (ns) | elapsedNs | ผล | จำนวนส่ง |
|---|---:|---:|---:|---|---:|
| K1 · ac.off | 902094 | 1024624 | null | allow 010 → 000 | 1 |
| K2 · ac.on | 2280684 | null | 1256060 | deny คง 000 | 0 |
| K3 · ac.on | 180055541631 | 180055871114 | 180054517007 | allow 000 → 010 | 1 |

หลังรอ 180.05 วินาทีส่ง K2 ซ้ำได้คำตอบเดิมทั้งรายการ สถานะยังเป็น 000 จึงส่ง K3 ด้วย ID ใหม่ ผลอ่านเป็น 010 ประวัติมีเพียง 3 รายการตรงกับคำตอบ K1, K2, K3 ตรวจ snapshot ของ v1 ก่อนและหลังแล้วตรงกัน ตัวอย่างนี้แสดงพฤติกรรมก่อนและหลังขอบเวลา ส่วนขอบ 180000 ms พอดีตรวจด้วย CE12-B

## วิธีทำซ้ำ

จากราก repo ใช้ Rust รุ่นเดียวกับ CI (1.96) และ Node 24

```sh
cargo fmt --all -- --check
cargo test --locked -p safeflow-api --lib home::live::tests
cargo test --workspace --locked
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
