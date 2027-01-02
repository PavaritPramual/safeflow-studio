# T3a · ผลเรียกตัวตรวจจำลอง MC04

ทดสอบบนฐาน `d7179f170a0401cb92c10818a59df480adf36b2f` ด้วย Rust 1.96.0
กับ [ตัวจำลองในชุดทดสอบ](../../../../../packages/automata-core/tests/verification_contract.rs)
เทียบ [ทะเบียน J1](../../j1-properties.json) กับ [รายการ T1 สองข้อ](../../core/verification/reference.json)
และ [P*](../../policy.json) ที่แยกจากนิยามผู้สมัคร

| งานและดัชนี | คาด | เรียก verify จริงใน mock | ผลที่ส่วนกลางตรวจพบ |
| --- | ---: | ---: | --- |
| [control](T3a-MC04-control/manifest.json) | 1 | 1 | ตรวจครบ 2 สูตร พบ true ทั้งคู่ ผ่านเฉพาะงานจำลอง |
| [swap](T3a-MC04-swap/manifest.json) | 0 | 0 | NO_FALSE_DENY อ้างบรรทัด 1 ส่วน NO_EARLY อ้างบรรทัด 2 ผิดทั้งสองคู่ ปฏิเสธก่อนตรึง |
| [before](T3a-MC04-before/manifest.json) | 0 | 0 | XML ต่างจากสำเนาที่ตรึงก่อนตรวจ |
| [after](T3a-MC04-after/manifest.json) | 1 | 1 | เปลี่ยน mapping พร้อมรายงานหลังรัน ปฏิเสธและเก็บผลดิบโดยไม่เรียกซ้ำ |

นับแยกตาม jobId ตรวจตัวนับทั้งในตัวเรียกกลางและใน mock ตัวอย่าง XML เป็นเพียง
`<mock/>` สำหรับทดสอบการเปลี่ยนไบต์ ไม่มีตัวแปลงหรือ UPPAAL ทำงาน
ไม่มีการตรวจบ้านจริง ไม่มีสิทธิ์ Active และไม่ได้รับรอง MC05
ค่า exitCode ในงานที่รันเป็นค่าตอบจาก mock งานที่หยุดก่อนรันเก็บ null และไม่มี stdout
ผลของสองสูตรนี้เป็น invariant ที่คาด true จึงไม่มีไฟล์เส้นทางเมื่อผ่าน

อ่าน outcome และ checkedResults ใน manifest เป็นผลของส่วนกลาง
reported.json คือคำอ้างของตัวจำลอง ซึ่งจงใจผิดในงาน after
mock-results.txt เก็บ stdout และ stderr.txt เก็บ stderr ตามไบต์จริงของ mock
prepared.json ของ swap เป็นข้อมูลเสนอที่ **ไม่ผ่าน** การตรวจครั้งแรก
ในกรณีที่ตรึงแล้วให้เทียบไฟล์แรกกับ changed.xml หรือ changed-mapping.json
แฮชใน manifest ใช้ SHA-256 ของแต่ละไฟล์ก่อนนำเข้า Git

## ทวนซ้ำจากราก repo

```sh
cargo test --locked -p automata-core --test verification_contract
out=$(mktemp -d)
T3A_EVIDENCE_DIR="$out" cargo test --locked -p automata-core --test verification_contract mc04_four_fresh_jobs -- --nocapture
for job in "$out"/T3a-MC04-*; do
  diff -ru "docs/experiments/0.4.0/evidence/verification/$(basename "$job")" "$job"
done
```

ใช้ไดเรกทอรีว่างสำหรับการทวนแต่ละครั้ง ตัวทดสอบห้ามเขียนทับงานเดิม
งานจริงต้องจอง jobId ข้ามโปรเซสในที่เก็บกลางด้วย ตัวเลือกปัจจุบันเก็บ ID ใน
Coordinator ระหว่างที่อินสแตนซ์นั้นทำงาน

## ขอบเขตการเชื่อม

- `verification::Coordinator::run` รับ Request ที่ส่วนกลางตรึง, Inputs และรายการ VerificationProvider
  ข้อมูลดิบของโมเดลคือ canonical bytes จาก T2 ส่วน P* จัดรูป JSON แบบเดียวกับ J1
  รักษาแฮชทะเบียนเต็มแยกจากชุดสูตรที่ใช้จริง
- Sample ใช้ reference สองข้อเท่านั้น Open ใช้ 23 ข้อและ NO_UNEXPECTED_INVALID
  Driver สำหรับ CE08 ใช้สามข้อพร้อมแฮชอินพุตและเวลา แยกจาก MOD-03 ใน Open
  การทดสอบ Open และ Driver จำลองผลเพื่อทวนสัญญาเท่านั้น
- ทดสอบการผูกชื่อสูตรกับไฟล์แบบหนึ่งสูตรต่อบรรทัดใน sample.q
  และผลแบบเลขสูตรตามด้วยค่าจริงใน mock-results.txt
  งาน T3b ต้องเพิ่มตัวอ่านผลจริง ตรวจ XML, Observer, พยานและการแปลงเวลาแยก
  ห้ามใช้ mock แทนเครื่องจริงหากเครื่องมือหรือสิทธิ์ไม่พร้อม
- `recheck` แยกงานทวนโมเดลกับงานทวน Runtime เมื่อ build เปลี่ยน
  ผลว่าอินพุตเดิมไม่ให้สิทธิ์เปิดใช้
