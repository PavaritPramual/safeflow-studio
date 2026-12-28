# Core 0.3.0 · T2 และ T3

ตรวจซ้ำ 28 ธันวาคม 2569 · ฐาน dev `f4189ae2622fbb6b9678587e7e05be2953caf4f0` · แผน [S1–S3 และ S7](../../../docs/test-plan.md#v030)

ใช้ [T1 ต้นฉบับ](https://github.com/PavaritPramual/safeflow-studio/commit/754b374f0aeaa760cac544ee95627846c6f711db) `754b374f0aeaa760cac544ee95627846c6f711db` และทดสอบด้วย checkout ของ [J2](https://github.com/PavaritPramual/safeflow-studio/blob/4f6623dce92f2e0920d213cc77653ec5be43b3ea/docs/experiments/0.3.0/core/J2-comparison.md) `4f6623dce92f2e0920d213cc77653ec5be43b3ea` ซึ่งคงข้อมูลทดสอบเดิม

## ขอบเขต

- T2 เพิ่มการตรวจแบบออฟไลน์ใน [home.rs](../src/home.rs) และ [fixture.rs](../src/home/fixture.rs) โดยเทียบทะเบียนบ้านที่แยกจากข้อมูลผู้สมัคร ใช้ตัวอ่านร่าง T1 เฉพาะตัวอย่าง กติกาการจัดรูปใช้กับโดเมนที่รองรับเท่านั้น ชื่อฟิลด์และทะเบียนที่ใช้งานร่วมจริงรอ J2 เข้า dev
- [model.rs](../src/model.rs) ตรวจความขัดแย้งและเส้นทับกันพร้อมตำแหน่งก่อนจัดรูป [engine.rs](../src/engine.rs) ตรวจคำขอซ้ำในชุดกฎ ช่วงเวลา และลำดับกฎ ตัวตัดสินยังรับ snapshot แบบ v1 ไม่มีการแก้ apps/api หรือ apps/web ไม่มีการเปิด ac.on ใน API
- ผล S3 มาจากตารางอ้างอิง [16 คู่](home-oracle-16.md) แยกจาก HOME-030-S1 P* v1.0 ทั้ง 32 ขั้นซึ่งทบทวนร่วมกันโดยมี AI ช่วย คง T_ref = 180000 ms ยังไม่ได้วัดคะแนน P* หรือยืนยันความสัมพันธ์กับ XML บ้าน

## ผลรันจากราก repo

ใช้ rustc 1.96.0 (ac68faa20), cargo 1.96.0 (30a34c682), rustfmt 1.9.0-stable, clippy 0.1.96 และ Python 3.14.4 ใช้ CARGO_HOME ชั่วคราวที่เขียนได้ ใช้ Cargo.lock เดียวกันทุกคำสั่งตรวจสุดท้าย

| คำสั่ง | ผลจริง |
| --- | --- |
| `cargo test --locked -p automata-core --test validation --test diagnostics --test matrix` | ผ่าน 34 ตก 0 ข้าม T1 ภายนอก 2 |
| `cargo fmt --all -- --check` | ผ่าน |
| `cargo test --workspace --locked` | ผ่าน 80 ตก 0 ข้าม 3 โดย Core ผ่าน 45 และ API ผ่าน 35 |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | ผ่าน |
| `cargo test --locked -p automata-core --test validation t1_ -- --ignored` เมื่อกำหนด T1_DIR | ผ่านเพิ่ม 2 ตก 0 เหลือ live_home_scenarios ที่ต้องใช้ API แยกและอยู่นอกขอบเขต Core |
| `cargo test --locked -p automata-core --test matrix -- --nocapture --test-threads=1` | ผ่านทั้งตารางปกติและการฉีด CE16 แยกกัน |

การรัน T1 ซ้ำให้ตั้ง `T1_DIR` เป็นพาธเต็มของ `docs/experiments/0.3.0/core` ใน checkout ของ T1 แล้วรันคำสั่งแถวที่ห้า ตัวอย่างเมื่ออยู่ในโครงสร้าง worktree ที่ใช้ตรวจครั้งนี้

```sh
export T1_DIR="$(realpath ../safeflow-rust-core/docs/experiments/0.3.0/core)"
(cd "$T1_DIR" && sha256sum -c SHA256SUMS.txt)
cargo test --locked -p automata-core --test validation t1_ -- --ignored
```

### S1 และ S2

[validation.rs](../tests/validation.rs) อ่านไฟล์ดิบตาม cases.json ตรวจครบ 21 นิยาม คาดผ่าน 7 และปฏิเสธ 14 ผลตรง 21/21 รวม code, path, elementId และ relatedPaths ในกรณีที่ปฏิเสธ ตรวจ bytes ที่จัดรูปและ SHA-256 ตรง 7/7 รวม TIME = LAYOUT = REORDER, TIME ≠ THRESHOLD และ CE16 = CE16-SWAP ไม่สร้าง semanticHash ให้ข้อมูลที่ตก

ตรวจ decisions 12 ไฟล์ โดย 11 ไฟล์โหลดได้และตรงใน outcome, reasonCode, evaluatedTransitionId, predictedState และ proposedReset ที่เทียบกับ v1 ได้ อีกไฟล์ CE15 ถูกปฏิเสธตั้งแต่โหลด ตามด้วยการทดสอบป้อนเส้นทับตรงใน [diagnostics.rs](../tests/diagnostics.rs) ได้ invalid / AMBIGUOUS_TRANSITION ไม่อ้างว่าตรวจข้อความหรือ ID ของ guard ครบทุกช่องร่าง และไม่มีการยืนยัน appliedTransitionId หรือ confirmedReset จาก Core

### S3

คาด allow 7 และ deny 9 ผลจริงตรง 16/16 ที่ [matrix.rs](../tests/matrix.rs) ป้อนตรงไม่อาศัยการเข้าถึงตามลำดับ บิตหลังมาจากคำทำนายที่ตรวจเทียบ หรือคงเดิมเมื่อ deny ไม่ได้อ่านอุปกรณ์

| ก่อน | คำสั่ง | ผล Core | reasonCode | หลัง |
| --- | --- | --- | --- | --- |
| 000 | ac.off | Deny | NO_ENABLED_TRANSITION | 000 |
| 000 | fan.on | Allow | TRANSITION_ALLOWED | 001 |
| 001 | ac.off | Deny | NO_ENABLED_TRANSITION | 001 |
| 001 | fan.on | Deny | NO_ENABLED_TRANSITION | 001 |
| 010 | ac.off | Allow | TRANSITION_ALLOWED | 000 |
| 010 | fan.on | Allow | TRANSITION_ALLOWED | 011 |
| 011 | ac.off | Allow | TRANSITION_ALLOWED | 001 |
| 011 | fan.on | Deny | NO_ENABLED_TRANSITION | 011 |
| 100 | ac.off | Deny | NO_ENABLED_TRANSITION | 100 |
| 100 | fan.on | Allow | TRANSITION_ALLOWED | 101 |
| 101 | ac.off | Deny | NO_ENABLED_TRANSITION | 101 |
| 101 | fan.on | Deny | NO_ENABLED_TRANSITION | 101 |
| 110 | ac.off | Allow | RECOVERY_ALLOWED | 100 |
| 110 | fan.on | Deny | POST_STATE_VIOLATION | 110 |
| 111 | ac.off | Allow | RECOVERY_ALLOWED | 101 |
| 111 | fan.on | Deny | NO_ENABLED_TRANSITION | 111 |

การฉีด CE16 ผ่าน determinism ทั้งสองลำดับ พบผลต่างเดียวที่ 000/fan.on จากคาด allow → 001 ได้ deny / GUARD_NOT_SATISFIED คง 000 ไม่มี primary transition และไม่มี reset นับเป็น false denial ของตัวกลาย แยกจากผลฐาน

### S7 · ติดขัดเรื่องสิทธิ์เครื่องมือ

ใช้ UPPAAL 5.0.0 rev. 714BA9DB36F49691 ตรวจรุ่นด้วย `verifyta -v` พบว่าดึงข้อมูลสิทธิ์ไม่ได้ รัน [ตัวตรวจ](../tests/verifyta/check.py) ด้วยพาธเต็มของ executable ที่ติดตั้ง คำสั่งหลังตัดพาธเครื่องออกมีดังนี้

```sh
python3 packages/automata-core/tests/verifyta/check.py --self-test
python3 packages/automata-core/tests/verifyta/check.py "$(command -v verifyta)"
```

ตัวตรวจเรียก `verifyta tiny.xml tiny.q` ใน [tests/verifyta](../tests/verifyta/) โดยใช้ options เริ่มต้น รอไม่เกิน 60 วินาที ผลจริง exit 1 พร้อมข้อความ `License does not cover verifier.` ไม่มีผลรายสูตรหรือ trace ที่ใช้ยืนยันได้

| สูตร | คาดจากโมเดลเล็ก | ผลจริง |
| --- | --- | --- |
| 1 · `E<> P.Done` | จริง รอ x ≥ 1 แล้วข้ามจาก Idle ได้ | ติดขัด |
| 2 · `A[] !P.Done` | เท็จ มีทางไป Done | ติดขัด |

รายงานสังเคราะห์ครบผ่าน 1/1 และตรวจจับรายงานว่าง ผลหาย หรือผลซ้ำครบ 6/6 การตรวจ parser แยกจากการยืนยันด้วยเครื่องมือ ต้องรันสองสูตรใหม่ในสภาพแวดล้อมที่มีสิทธิ์ก่อนปิด S7
