# ค่าแฮชตัวอย่างตาม C01

คอลัมน์ SHA-256 เป็นค่าคาดหมายของ semanticHash ในร่างนี้ ใช้สำหรับเทียบกับ Rust ใน T2 ข้อมูลตัวอย่างเก็บใน `models/` และผลจัดรูปเก็บใน `canonical/` เป็น UTF-8 ไม่มี BOM และไม่มี newline ท้ายไฟล์

| ก่อนจัดรูป | หลังจัดรูป | SHA-256 |
|---|---|---|
| [BASE](models/BASE.json) | [JSON](canonical/BASE.json) | `e623087f6a8bacbd0f15bb96060b07dbeb70f44b7bfec7e14ab0d0864d4c133d` |
| [TIME](models/TIME.json) | [JSON](canonical/TIME.json) | `42eaba1bdeecf6770d97c4ab3b4c3976b63e68177be9643b1775b49ecb0f7e8c` |
| [LAYOUT](models/LAYOUT.json) | [JSON](canonical/LAYOUT.json) | `42eaba1bdeecf6770d97c4ab3b4c3976b63e68177be9643b1775b49ecb0f7e8c` |
| [REORDER](models/REORDER.json) | [JSON](canonical/REORDER.json) | `42eaba1bdeecf6770d97c4ab3b4c3976b63e68177be9643b1775b49ecb0f7e8c` |
| [THRESHOLD](models/THRESHOLD.json) | [JSON](canonical/THRESHOLD.json) | `f3c00b971989f99ab8e618e0955c66d004fee26c8d70b26eed7bf2e57577c73e` |
| [CE16](models/CE16.json) | [JSON](canonical/CE16.json) | `e1db124da70cb97c683b646ef640396e0e2bf5abfb2d1d716c41d5641809d10b` |
| [CE16-SWAP](models/CE16-SWAP.json) | [JSON](canonical/CE16-SWAP.json) | `e1db124da70cb97c683b646ef640396e0e2bf5abfb2d1d716c41d5641809d10b` |

## วิธีคำนวณที่เสนอ

1. เริ่มจาก bytes ดิบ ตรวจคีย์ซ้ำทุกระดับก่อนสร้าง map ตัวอย่าง KEY จงใจซ้ำที่ /definition/initial/acOn แม้ parser ทั่วไปอาจเหลือค่าที่ถูกต้องเพียงค่าเดียว ให้ปฏิเสธก่อนคำนวณ
2. ตรวจรูปแบบและความหมายก่อนเลือกเฉพาะค่า object ของ `definition` ทั้งก้อน โดยไม่รวมคีย์ชั้นนอกและ layout คงรุ่น schema, profile, model ID/revision, หน่วย, ลำดับตัดสิน, binding, initial, locations, clocks, transitions, guard, update, reset, rules และ activeRuleIds ครบ
3. เรียง locations, bindings, clocks, transitions, rules และ guard ในแต่ละเส้นตาม id แบบ ASCII จากน้อยไปมาก เรียงสมาชิกของ reset และ activeRuleIds ตามชื่อ เก็บ decisionOrder ตามลำดับเดิม ห้ามเรียงลำดับ input, trace หรือบันทึกการเรียกอุปกรณ์ ใช้ลำดับอธิบายที่คงที่ตามชนิดแล้ว ID
4. ใช้ [JCS ตาม RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.html) แล้วคำนวณ SHA-256 บน bytes ผลลัพธ์ แสดง hex ตัวพิมพ์เล็ก ตัวอย่างนี้จำกัดคีย์และข้อความในนิยามเป็น ASCII ใช้ Boolean และจำนวนเต็มที่แทนได้ตรง ไม่มีเลขทศนิยม สคริปต์เตรียมตัวอย่างใช้ Python และตรวจทานซ้ำด้วย Node.js ทั้ง bytes และ hash ภายใต้โดเมนดังกล่าว การตรวจนี้ไม่ครอบคลุม JCS ทั่วไป
5. ใช้ `sha256sum canonical/*.json` ที่โฟลเดอร์นี้เพื่อตรวจคอลัมน์ SHA-256 โดยตรง แยกจาก `sha256sum -c SHA256SUMS.txt` ซึ่งตรวจความครบของไฟล์ทั้งชุด

## เกณฑ์เปรียบเทียบ

- TIME = LAYOUT = REORDER การย้ายกล่องหรือสลับเฉพาะเซตที่ไม่มีผลต่อลำดับตัดสินต้องได้ bytes เดียวกัน
- TIME ≠ THRESHOLD เปลี่ยนเฉพาะ `/definition/transitions/2/guard/1/minMs` จาก 180000 เป็น 180001 ที่ elapsed 180000 ผู้สมัครจะปฏิเสธผิดเมื่อเทียบกับ T_ref=180000
- CE16 = CE16-SWAP ต้องได้ hash และคำอธิบายตรงกัน แม้แบบจำลองทั้งสองจะปฏิเสธผิดในกรณี 000/fan.on
- ตัวอย่างเปลี่ยน T เปรียบเทียบร่างก่อนลงทะเบียนเพื่อแยกผลของตัวแปรเดียว การนำไปใช้งานต้องสร้าง revision ใหม่และทวนสอบใหม่ ห้ามเขียนทับฉบับที่ตรึงแล้ว CE27 ทดสอบการแอบเปลี่ยนเนื้อหากฎเดิมที่ตรึงไว้ จึงต้องตกตั้งแต่ validation
- กรณี reject ใช้ semanticHash=null ตามข้อเสนอ ไม่ให้สิทธิ์นำไปใช้ เก็บ oracleHash, trace digest, layout revision และ build evidence ต่างหาก ไม่ใช้ SHA-256 ของ 06 เป็น oracleHash อัตโนมัติ

Rust เป็นผู้สร้างค่าใช้งานจริงเมื่อพัฒนาถึง T2 เว็บอ่านค่าที่ Backend ส่งกลับ ชุดนี้ให้ค่าอ้างอิงสำหรับทดสอบเท่านั้น
