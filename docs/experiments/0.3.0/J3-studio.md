# J3 · การตรวจร่วมระยะแรกของ Studio

ผลติดตามอยู่ใน [รายงานตรวจอิสระ J3.1–J3.4](J3-independent-review.md) ซึ่งตรวจ R14 เพิ่มและระบุ A01–A04 ที่ต้องจัดการก่อนปิดรุ่น บันทึกด้านล่างคงผลรอบแรกไว้

29 ธันวาคม 2569 · ฝั่ง Pavarit ตรวจด้วย Codex · โค้ดที่รัน [261e9c6](https://github.com/PavaritPramual/safeflow-studio/commit/261e9c6f8e7d26d1feec0abc37d86b8b33f8ff8e) หลังรวม [#33](https://github.com/PavaritPramual/safeflow-studio/pull/33) · [J2](J2-acceptance.md) · [เกณฑ์ S1–S7](../../test-plan.md#v030)

## ผลบนฐานที่รวมแล้ว

| ส่วน | การตรวจ | ผลและขอบเขต |
| --- | --- | --- |
| S1 · ตัวอย่างร่วม | Node 24.19.0 และ PowerShell เทียบ T1 กับ P1 ตาม [Draft 3](studio/draft-3/README.md) | 33/33, SHA-256 45/45, schema 12/12 และปฏิเสธข้อมูลผิด 17/17 อินพุตและคำตัดสินตรง 12/12 |
| Rust | Linux Docker 29.6.2, Rust 1.96.1, fmt, Clippy และ workspace | ผ่าน 83 ข้อ อีก 3 ข้อที่ต้องใช้ทรัพยากรแยกรันผ่านภายหลัง ได้แก่ validation กับ T1 จริง 2 ข้อและ live_home_scenarios 1 ข้อ |
| S4 · v1 | [HTTP smoke](../../../scripts/test-home-simulator-http.ps1) และ [ชุดตรวจ J3](../../../scripts/test-j3-studio.mjs) กับ API binary ใหม่ | ผ่าน state สี่ฟิลด์ การ reset แบบเดิมและ H1 เปิดหน้าต่างแล้วปิดแอร์ ตรวจ transition และค่าที่อ่านจริง |
| S4 · CE28 | ส่ง K1 ซ้ำแล้วส่ง K2 ด้วยคำสั่งเดิม | ได้ผล K1 เดิม ประวัติไม่เพิ่ม K2 ประเมินใหม่เป็น deny / NO_ENABLED_TRANSITION จำนวนการเรียกที่ API บันทึกไว้สำหรับ K1 และ K2 เท่ากับ 1 และ 0 |
| S4 · CE29 | ส่ง token เดิมทั้งก่อนและหลังเริ่มรอบใหม่ | คง createdRunId เดิมและ currentRunId ล่าสุด รอบปัจจุบันยังเป็น 110 คำขอผิด 4 แบบตอบ 409 ครบ ประวัติรอบก่อนคงอยู่ |
| S5 · เวลาและความล้มเหลว | [time_evidence.rs](../../../apps/api/tests/time_evidence.rs) และ [fixture บนเว็บ](../../../apps/web/tests/evidence.spec.ts) | ผ่านในขอบเขตข้อมูลทดสอบ รวม M6 ทั้งสองแบบและ CE31 ไม่ถือเป็นการฉีดความผิดพลาดผ่าน HTTP จริง |
| S6 · เว็บ | TypeScript, pnpm test, Chromium กับ Rust และกรณีจำลอง | typecheck ผ่าน, 3/3 และ 103/103 ตามลำดับ หลังปิดบริการผ่านอีก 5/5 รวมเปิดและส่งออก H1–H4 และ NEW-01/02 ตรงกับประวัติที่บันทึกไว้ 6 ไฟล์ 16 ขั้น |
| สถานการณ์เดิม | [ตัวรัน](../../../scripts/test-home-scenarios.ps1) ใช้เกณฑ์ ece7cb4 | controlled-adapter, controlled-core และ live-http ผ่าน 7/7 จุดในแต่ละโหมด ตรวจไฟล์ผลทั้งสามกับ manifest แล้ว ชุดนี้แยกจาก P* 32 ขั้น |

CI ของ commit หลังรวมผ่านทั้ง [CI](https://github.com/PavaritPramual/safeflow-studio/actions/runs/52466095707) และ [Rust pilot](https://github.com/PavaritPramual/safeflow-studio/actions/runs/52466095621) ชุดตรวจ J3 ใหม่รันในเครื่องแยกจากสอง workflow นี้

## ทำซ้ำ S4

ใช้ Rust API ที่เพิ่งเปิดใหม่ในเครื่องสำหรับทดสอบโดยเฉพาะ ห้ามใช้รอบที่ต้องเก็บรักษา สคริปต์สร้างหลายรอบและเปลี่ยนสถานะของตัวจำลอง ใช้พอร์ต loopback ที่โปรเจกต์ทดสอบเปิดไว้ เริ่มก่อนมีผู้เขียนรายอื่น เช่น เมื่อใช้พอร์ต 3000 ที่ว่างอยู่

```powershell
docker compose -p safeflow-j3-check up --build --wait -d
# เมื่อบริการพร้อมและเป็นตัวจำลองใหม่ของชุดนี้
$env:J3_DISPOSABLE_PORT = '3000'
$env:J3_REPORT = Join-Path $PWD ('j3-http-' + [guid]::NewGuid() + '.json')
node --test scripts/test-j3-studio.mjs
# เมื่อเก็บหลักฐานของบริการนี้ครบแล้ว
docker compose -p safeflow-j3-check down
```

การบันทึกไฟล์เป็นตัวเลือก ใช้พาธใหม่เสมอ สคริปต์เทียบข้อมูลคงที่กับ P1 และตรวจเวลาจริงจากคำตอบซ้ำกับประวัติเดิม ไม่บังคับเวลา Live ให้ตรง Controlled ไม่ส่งเวลา นโยบาย หรือ fault จากตัวอย่างไปให้ API การกู้คำตอบใน CE29 จำลองโดยส่งคำขอเดิมซ้ำโดยไม่ได้ตัดเครือข่าย

## ยังไม่รับรองรุ่น

- เก็บหลักฐานสิทธิ์เริ่มรอบ R14 ทีละเงื่อนไข รวม build ที่ไม่ผ่าน และแยกจากการตรวจ token ใน CE29 ตรวจส่วนที่เหลือตามตาราง S4–S5 ร่วมกัน
- ตรวจผลของ Core และหลักฐานเครื่องมือ S2, S3 และ S7 กับ Teeramet บนฐานเดียวกัน การทดสอบ Rust ในเครื่องไม่ยืนยันผลรายสูตรจาก verifyta
- ตรวจหลักฐานร่วมและกรณียังไม่รันก่อนรับรุ่น ไม่อ้างผล M6-AFTER, CE31 หรือ ac.on จาก fixture เป็นผล Live
