# การออกแบบหน้า Studio

## หน้าที่ของแต่ละหน้า (12 ธันวาคม 2569)

| หน้า | ใช้ทำอะไร | สถานะบน dev หลัง PR #14 |
| --- | --- | --- |
| Home Dashboard | ดูสถานะปัจจุบันของหน้าต่าง แอร์ และพัดลมจาก `GET /api/v1/home/state` เปิดได้โดยไม่ต้องมีรหัสรอบ | อ่านค่า รีเฟรช และลองใหม่ได้ |
| Experiments | เริ่มรอบ สร้างเหตุการณ์ภายนอก และเปิดประวัติของรอบนั้น | เปิดได้ที่ `/experiments` เมื่อใช้ Rust API |
| Run History | ดูสถานะต้นรอบ ลำดับเหตุการณ์ เวลา และสถานะก่อน–หลังจาก Rust API ตามรหัสรอบ | เปิดได้ที่ `/run-history?runId=...` |
| Rule Editor | วาดออโตมาตาและเก็บฉบับร่างในเบราว์เซอร์ | เปิดได้ที่ `/rules` |
| Devices และ AI Log | จัดการอุปกรณ์และดูบันทึก AI ในอนาคต | มีเมนู พื้นที่เนื้อหายังว่าง |

Dashboard ตอบว่า “ตอนนี้บ้านเป็นอย่างไร” ส่วน Run History ตอบว่า “ในรอบที่เลือกเกิดอะไรขึ้น” หากอ่านสถานะบ้านไม่ได้ ให้แสดงข้อผิดพลาดและ Retry การรีเฟรชต้องอ่านค่าอย่างเดียว ดู [ลำดับงาน Experiments](implementation-plan.md#studio-experiments)

| สิ่งที่ศึกษา | การใช้ใน Studio |
| --- | --- |
| การ์ดอุปกรณ์ของ Home Assistant แสดงชื่อและสถานะ พร้อมคำสั่งที่อุปกรณ์รองรับ | ให้หนึ่งการ์ดต่อหน้าต่าง แอร์ และพัดลม ใช้ข้อความ Open, Closed, On และ Off โดยใช้สถานะที่ API ส่งกลับ |
| UPPAAL มีพื้นที่วาดออโตมาตาและพื้นที่ทดลองแยกกัน และใช้วงกลมสองชั้นกับ initial location | ใช้เมนูแยก Dashboard กับ Rule Editor และวาดวงกลมสองชั้นโดยรักษาข้อมูลฉบับร่างเดิม |
| WCAG 4.1.3 แนะนำให้เทคโนโลยีช่วยการเข้าถึงรับรู้ข้อความที่เปลี่ยนโดยไม่ต้องย้ายโฟกัส | ประกาศการโหลด การอ่านสถานะสำเร็จ และข้อผิดพลาดจาก API ผ่าน live region และให้กด Retry ได้ด้วยแป้นพิมพ์ |

- [Home Assistant Tile Card](https://contributors.home-assistant.io/design/dashboards/tile-card/)
- [UPPAAL Simulation Control](https://docs.uppaal.org/gui-reference/concrete-simulator/simulation-control/)
- [UPPAAL Locations](https://docs.uppaal.org/language-reference/system-description/templates/locations/)
- [W3C Status Messages](https://www.w3.org/WAI/WCAG21/Understanding/status-messages)

## งานที่ต้องเพิ่มตามแผน v1.3

- Experiments จะส่งรหัสรอบที่คาดไว้ให้ API ตรวจก่อนเขียน เมื่อรอบเปลี่ยนให้แจ้งผู้ทดลองและเปิดดูประวัติรอบเดิมได้ ปุ่มคำสั่งควบคุมจะแสดงเมื่อเชื่อม Core จริง
- Rule Editor จะให้เลือกข้อมูลเหตุการณ์ guard นาฬิกา และ reset บนลูกศร แสดงฉบับที่กำลังแก้ ผลตรวจรายข้อ และฉบับที่ใช้งาน แยกการจัดวางออกจากความหมาย
- Run History จะเทียบสถานะที่ Core ทำนายกับผลที่ตัวจำลองอ่านกลับ และแสดงเหตุผลพร้อมรหัสกฎ ดู [สัญญาข้อมูล](core-contract.md)

## เปิดและทดสอบ

เปิด backend ด้วย `pnpm start` และเปิดเว็บด้วย `pnpm dev:web` หน้าเว็บจะเรียก API เดียวกันผ่าน Vite proxy ที่ชี้ไปยังพอร์ต 3000 หากเลือกใช้ Rust pilot แทน ให้เปิด Rust API และตั้งตัวแปร `STUDIO_API_TARGET` เป็น `http://127.0.0.1:3001` ก่อนเริ่มเว็บ เมื่อ deploy ไฟล์จาก `vite build` ให้ตั้ง reverse proxy สำหรับ `/api` และตั้งเว็บเซิร์ฟเวอร์ให้ส่ง `index.html` สำหรับเส้นทางหน้า Studio

เปิด Dashboard แล้วตรวจค่าที่อ่านจาก API กด Refresh และเทียบกับ `GET /api/v1/home/state` เมื่อการเชื่อมต่อขาด ให้ตรวจว่าหน้าเว็บแสดงข้อความและลองใหม่ได้ หลังสลับไป Rule Editor ควรเพิ่มสถานะ กำหนดสถานะเริ่มต้น และเปิดกลับมาจากฉบับร่างที่บันทึกในเบราว์เซอร์ได้

ชุดทดสอบ Playwright เปิดเว็บจาก production build รันด้วยคำสั่งด้านล่างจากราก repository

```sh
pnpm --filter @safeflow/web exec playwright install chromium
pnpm --filter @safeflow/web test:e2e
```

ชุดทดสอบเปิด TypeScript API ให้โดยปริยาย หากตั้ง `STUDIO_API_TARGET` ให้เปิดตัวจำลองที่ URL นั้นก่อนรันเทสต์

## เริ่มรอบและเปิดประวัติ

เมื่อเปิดเว็บโดยชี้ไปที่ Rust API ให้เข้า **Experiments** แล้วกด **Start new run** กดเปิดหรือปิดหน้าต่างตามต้องการ แล้วใช้ **View history** เปิดรอบที่เพิ่งทดลอง หากต้องการหลายรอบให้เก็บลิงก์ของแต่ละรอบก่อนเริ่มรอบใหม่

Rust pilot ใช้รอบที่กำลังทำงานร่วมกันทั้งเซิร์ฟเวอร์ ให้ทดลองทีละคนต่อเซิร์ฟเวอร์ หน้าเว็บอ่านประวัติกลับเพื่อยืนยันว่าเหตุการณ์อยู่ในรอบที่เลือก หากอีกเครื่องเริ่มรอบใหม่พร้อมกัน API อาจบันทึกเหตุการณ์เข้ารอบใหม่ และหน้าเดิมจะแจ้งว่ายืนยันไม่ได้

## เปิด Run History

หน้า Run History อ่าน `GET /api/v1/home/runs/{runId}` จาก [Rust pilot](https://github.com/PavaritPramual/safeflow-studio/blob/70d42a4/docs/rust-api.md) ตั้ง `STUDIO_API_TARGET` ให้ชี้ไปที่ Rust API ก่อนเปิดเว็บ

เมื่อเริ่มรอบใหม่ด้วย `POST /api/v1/home/reset` ให้เก็บ `runId` จากผลตอบกลับแล้ววางใน Run History สามารถใช้ลิงก์ `/run-history?runId=...` เปิดรอบเดิมและกด Refresh history เพื่ออ่านเหตุการณ์ล่าสุด API เก็บประวัติในหน่วยความจำของเซิร์ฟเวอร์

เทสต์เว็บชุดปัจจุบันมีกรณีที่คาดว่า Core ยังไม่พร้อมและ API จะตอบ invalid ให้ใช้ Rust pilot ที่ 70d42a4 สำหรับกรณีนี้ เมื่อรวม Core จริง ให้ทดสอบกรณีดังกล่าวบนเซิร์ฟเวอร์ที่ตั้งค่าให้ขาด Core แยกจากชุดตัดสินจริง

```powershell
$env:STUDIO_API_TARGET = 'http://127.0.0.1:3001'
$env:RUN_HISTORY_E2E = '1'
pnpm --filter @safeflow/web test:e2e
```
