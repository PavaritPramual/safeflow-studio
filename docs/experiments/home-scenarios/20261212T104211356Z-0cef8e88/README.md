# ผลรัน 12 ธันวาคม 2569 บนเครื่อง Pavarit

**สถานะ HTTP จริงยังติดที่ Core** [โค้ด 0cef8e8](https://github.com/PavaritPramual/safeflow-studio/commit/0cef8e886b847ae9168211194e8a0adaa7670809) รันใน Docker โดยใช้ [เกณฑ์ ece7cb4](https://github.com/PavaritPramual/safeflow-studio/blob/ece7cb44147e2fabd3f880292bb4323139a4e6de/docs/experiments/rust-pilot-home-oracle-v1.0.md) และ [วิธีทดสอบ](../README.md) สคริปต์คืนรหัส 2

| กรณี | เวลาควบคุม (ms) | สถานะก่อน | คำสั่งหลัก | ผลเมื่อใช้คำตอบควบคุม | สถานะอ่านกลับในชุดควบคุม | ผล HTTP จากเซิร์ฟเวอร์จริง |
| --- | ---: | --- | --- | --- | --- | --- |
| H1 | 50 | 110 | ac.off | allow | 100 | invalid |
| H2 | 50 | 110 | fan.on | deny | 110 | invalid |
| H3 | 75 | 100 | fan.on | allow | 101 | เตรียมบ้านไม่ได้เพราะ ac.off คืน invalid |
| H4 ครั้งแรก | 50 | 110 | fan.on | deny | 110 | invalid |
| H4 ครั้งที่สอง | 75 | 110 | fan.on | deny | 110 | invalid |
| NEW-01 | 91 | 001 | fan.on | deny | 001 | เตรียมบ้านไม่ได้เพราะ fan.on คืน invalid |
| NEW-02 | 117 | 111 | ac.off | allow | 101 | เตรียมบ้านไม่ได้เพราะ fan.on คืน invalid |

เรียงบิตหน้าต่าง / แอร์ / พัดลม โดย 1 คือเปิด และ 0 คือปิด

- [ผลควบคุม](controlled-adapter.json) ตรงเกณฑ์ทั้งเจ็ดแถว เมื่อฉีดผลตัดสินในเทสต์ ตัวจำลองทำงานและบันทึกประวัติได้ตามคาด
- [ผล HTTP จริง](live-http.json) เซิร์ฟเวอร์คืน HTTP 500 พร้อม `Automata Core is not configured.` ในทุกคำขอคำสั่ง รวมคำสั่งหลักสี่ครั้งและคำสั่งเตรียมสามครั้ง เหลือคำสั่งหลักสามครั้งที่ไม่ได้ส่ง จึงยังคำนวณอัตราอนุญาตผิดและปฏิเสธผิดไม่ได้
- [ข้อมูลรุ่นและค่า SHA-256](manifest.json) ใช้ตรวจไฟล์ต้นฉบับ บันทึกนี้มาจากเครื่องเดียว หลังเชื่อม Core ให้รันซ้ำบนเครื่องทั้งสองจาก commit เดียวกันและเก็บเป็นรอบใหม่
