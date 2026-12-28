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
| `cargo test --locked -p automata-core --test validation --test diagnostics --test matrix` | ผ่าน 37 ตก 0 ข้าม T1 ภายนอก 2 |
| `cargo fmt --all -- --check` | ผ่าน |
| `cargo test --workspace --locked` | ผ่าน 83 ตก 0 ข้าม 3 โดย Core ผ่าน 48 และ API ผ่าน 35 |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | ผ่าน |
| `cargo test --locked -p automata-core --test validation t1_ -- --ignored` เมื่อกำหนด T1_DIR | ผ่านเพิ่ม 2 ตก 0 เหลือ live_home_scenarios ที่ต้องใช้ API แยกและอยู่นอกขอบเขต Core |
| `cargo test --locked -p automata-core --test matrix -- --nocapture --test-threads=1` | ผ่านทั้งตารางปกติและการฉีด CE16 แยกกัน |

การรัน T1 ซ้ำให้ตั้ง `T1_DIR` เป็นพาธเต็มของ `docs/experiments/0.3.0/core` ใน checkout ของ T1 แล้วรันคำสั่งแถวที่ห้า ตัวอย่างเมื่ออยู่ในโครงสร้าง worktree ที่ใช้ตรวจครั้งนี้

```sh
export T1_DIR="$(realpath ../safeflow-rust-core/docs/experiments/0.3.0/core)"
(cd "$T1_DIR" && sha256sum -c SHA256SUMS.txt)
cargo test --locked -p automata-core --test validation t1_ -- --ignored
```

### ตรวจซ้ำตาม [PR #32](https://github.com/PavaritPramual/safeflow-studio/pull/32#pullrequestreview-6528052097) · R01 และ R02

เพิ่มการทดสอบ 3 ข้อใน [validation.rs](../tests/validation.rs) และ [diagnostics.rs](../tests/diagnostics.rs) รันกับโค้ดเดิมที่ `f9dacb3` ตกทั้ง 3 ข้อ หลังแก้ผ่านทั้ง 3 ข้อ รันซ้ำจากราก repo ได้ด้วยคำสั่งนี้

```sh
cargo test --locked -p automata-core --test validation --test diagnostics --no-fail-fast -- direct_request_must duplicate_key_
```

| กรณี | สิ่งที่คาด | ผลที่ตรวจได้ |
| --- | --- | --- |
| R01 · เพิ่ม `fan-block@1` ในโมเดล ทดสอบ `decide_with` ที่ `000 / fan.on / 50 ms` | นโยบายอนุมัติเฉพาะ `window-ac@1` ต้องยอมรับเฉพาะชุดนั้น | ชุดตรงได้ Allow → 001 ชุดเกินทั้งสองลำดับได้ Invalid / RULE_NOT_FOUND ระบุ `fan-block` ไม่มี transition, next state หรือ reset |
| R01 · ให้นโยบายอนุมัติทั้งสองกฎ | ผลต้องเหมือนกันเมื่อสลับลำดับคำขอ และต้องตรวจ revision | ทั้งสองลำดับได้ Deny / POST_STATE_VIOLATION เมื่อเปลี่ยนคำขอเป็น `fan-block@2` ได้ Invalid / RULE_NOT_FOUND |
| R02 · สลับ `model` กับ `initial` โดยเก็บคีย์ `acOn` ซ้ำ | code, path และ elementId ต้องคงเดิม | ได้ DUPLICATE_KEY ที่ `/definition/initial/acOn` และ `smart-home` ทั้งสองลำดับ ตรวจซ้ำกับสำเนา T1 `models/KEY.json` โดยย้ายบล็อก `model` ไปก่อน `locations` แล้วรัน `t1_manifest_matches_raw_bytes_and_diagnostics` ผ่าน 21/21 |
| R02 · พบ `model.id` สองค่า | ห้ามเลือก ID ที่กำกวม | ได้ DUPLICATE_KEY ที่ `/definition/model/id` และ elementId ว่าง |

การตรวจนี้ครอบคลุม Core โดยตรงและตัวอ่านไฟล์ T1 ส่วน J2 ใช้ตัวอย่างอีกสาขา รอบนี้ตรวจ S7 ซ้ำจากไฟล์หลักฐานเดิมเท่านั้น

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

### S7 · ผ่านบนเครื่องทดสอบของ Teeramet

28 ธันวาคม 2569 · UPPAAL 5.0.0 rev. 714BA9DB36F49691 · ตรวจความพร้อมของ verifier ด้วย [tiny.xml](../tests/verifyta/tiny.xml) และ [tiny.q](../tests/verifyta/tiny.q) จาก `d9c5c14` โมเดลและสูตรคงเดิม การตรวจนี้ยังไม่ครอบคลุม XML บ้านหรือการตรวจรับ J3

| สูตร | ผลที่คาดและเหตุผล | GUI | verifyta CLI | ตัวอ่านผล |
| --- | --- | --- | --- | --- |
| 1 · `E<> P.Done` | จริง เมื่อรอจน x ≥ 1 จะมีทางเดินจาก Idle ไป Done | เขียว | satisfied | True |
| 2 · `A[] !P.Done` | เท็จ เส้นทางเดียวกันเป็นตัวอย่างค้านข้อความที่ว่าไม่ถึง Done ทุกเส้นทาง | แดง | NOT satisfied | False |

![UPPAAL Verifier แสดงสูตร 1 สีเขียว และสูตร 2 สีแดง](evidence/s7/uppaal-gui.webp)

#### ที่มาของหลักฐาน

- **รันจริงโดย Teeramet** ภาพด้านบนมาจากหน้า Verifier ผล CLI ด้านล่างถอดจากข้อความ Terminal ที่ส่งให้ตรวจ เก็บข้อความที่แสดงผลโดยตัด prompt, พาธเครื่อง และข้อมูลผู้ถือสิทธิ์ออก ไฟล์ข้อความเป็น transcript ที่อ่านได้ จึงไม่มีรหัสควบคุมของ Terminal
- [ผล verifyta โดยตรง](evidence/s7/verifyta.txt) ใช้ seed `1798434984` และ [ผลผ่าน check.py หลังแก้ ANSI](evidence/s7/check-user.txt) ใช้ seed `1798435599` ทั้งสองรอบใช้ค่าเริ่มต้น ค้นหาแบบ breadth first และเลือก Generating no trace จึงไม่มีไฟล์ trace ผลทั้งสองสูตรตรงกัน ตัวตรวจในรอบของ Teeramet ยังมีรายงานสังเคราะห์ที่ถูกต้อง 1 ชุดและกรณีปฏิเสธ 6 ชุด
- **ทดสอบซ้ำแบบออฟไลน์** ตัวอ่านเดิมใน `d9c5c14` ปฏิเสธรายงานเมื่อเติมรหัสล้างบรรทัด `ESC[2K` ตามที่พบจาก `cat -A` หลังแก้ [check.py](../tests/verifyta/check.py) อ่านรูปแบบปกติและ ANSI ผ่าน 2/2 ปฏิเสธรายงานที่ไม่ครบหรือซ้ำ 6/6 และ [test_check.py](../tests/verifyta/test_check.py) ผ่าน 2/2 ทั้งการอ่าน transcript จริงสองรอบ และการจำลองลบคำตอบทีละสูตรเมื่อมีรหัส ANSI
- **ข้อจำกัดการรันซ้ำ** การเรียก verifier ในสภาพแวดล้อมผู้ช่วยยังได้ exit 1 พร้อม `License does not cover verifier.` จึงใช้ผลจริงจากเครื่อง Teeramet สำหรับ S7 การทดสอบ parser แบบออฟไลน์ไม่ได้สร้างผลทวนสอบใหม่

#### วิธีตรวจซ้ำ

จากราก repo ให้ตรวจไฟล์และตัวอ่านโดยไม่ต้องใช้สิทธิ์ UPPAAL

```sh
cd packages/automata-core
sha256sum -c docs/evidence/s7/SHA256SUMS.txt
python3 -B tests/verifyta/check.py --self-test
python3 -B tests/verifyta/test_check.py -v
```

สำหรับเครื่องที่มีสิทธิ์ ให้รันต่อจากโฟลเดอร์เดียวกัน กำหนด `VERIFYTA` เป็นพาธ executable หากไม่ได้อยู่ใน PATH คำสั่งแรกเก็บเฉพาะรุ่นของเครื่องมือ ตรวจเนื้อหาก่อนเผยแพร่ทุกครั้ง

```sh
cd tests/verifyta
VERIFYTA="${VERIFYTA:-verifyta}"
"$VERIFYTA" -v 2>&1 | grep '^UPPAAL ' | head -1
"$VERIFYTA" tiny.xml tiny.q
python3 check.py "$VERIFYTA"
```

ตัวตรวจรอไม่เกิน 60 วินาที ต้องได้ผลครบสองสูตรตามตารางและจบด้วย `S7 verified formula 1 true and formula 2 false` จึงถือว่าผ่าน
