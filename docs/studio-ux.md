# การออกแบบหน้า Studio

ตรวจหน้าเดิมในเบราว์เซอร์แล้วพบว่าหน้า Home Dashboard ยังไม่มีเนื้อหา และ Rule Editor เปิดเป็นกระดานพร้อมแถบเครื่องมือ ผู้ทดลองจึงต้องเรียก API ด้วยตนเองเมื่ออยากเห็นสถานะบ้าน

| สิ่งที่ศึกษา | การใช้ใน Studio |
| --- | --- |
| การ์ดอุปกรณ์ของ Home Assistant แสดงชื่อและสถานะ พร้อมคำสั่งที่อุปกรณ์รองรับ | ให้หนึ่งการ์ดต่อหน้าต่าง แอร์ และพัดลม ใช้ข้อความ Open, Closed, On และ Off และมีปุ่มเปลี่ยนเฉพาะสถานะหน้าต่างตาม API |
| UPPAAL มีพื้นที่วาดออโตมาตาและพื้นที่ทดลองแยกกัน และใช้วงกลมสองชั้นกับ initial location | ใช้เมนูแยก Dashboard กับ Rule Editor และวาดวงกลมสองชั้นโดยรักษาข้อมูลฉบับร่างเดิม |
| WCAG 4.1.3 แนะนำให้เทคโนโลยีช่วยการเข้าถึงรับรู้ข้อความที่เปลี่ยนโดยไม่ต้องย้ายโฟกัส | ประกาศการโหลด การอ่านสถานะสำเร็จ และข้อผิดพลาดจาก API ผ่าน live region และให้กด Retry ได้ด้วยแป้นพิมพ์ |

- [Home Assistant Tile Card](https://contributors.home-assistant.io/design/dashboards/tile-card/)
- [UPPAAL Simulation Control](https://docs.uppaal.org/gui-reference/concrete-simulator/simulation-control/)
- [UPPAAL Locations](https://docs.uppaal.org/language-reference/system-description/templates/locations/)
- [W3C Status Messages](https://www.w3.org/WAI/WCAG21/Understanding/status-messages)

## เปิดและทดสอบ

เปิด backend ด้วย `pnpm start` และเปิดเว็บด้วย `pnpm dev:web` หน้าเว็บจะเรียก API เดียวกันผ่าน Vite proxy ที่ชี้ไปยังพอร์ต 3000 หากเลือกใช้ Rust pilot แทน ให้เปิด Rust API และตั้งตัวแปร `STUDIO_API_TARGET` เป็น `http://127.0.0.1:3001` ก่อนเริ่มเว็บ เมื่อ deploy ไฟล์จาก `vite build` ให้ตั้ง reverse proxy สำหรับ `/api` และตั้งเว็บเซิร์ฟเวอร์ให้ส่ง `index.html` สำหรับเส้นทางหน้า Studio

เปิด Dashboard แล้วตรวจค่าที่อ่านจาก API กดเปิดและปิดหน้าต่าง และเทียบสถานะหลังคำสั่งกับ `GET /api/v1/home/state` เมื่อการเชื่อมต่อขาด ให้ตรวจว่าหน้าเว็บแสดงข้อความและลองใหม่ได้ หลังสลับไป Rule Editor ควรเพิ่มสถานะ กำหนดสถานะเริ่มต้น และเปิดกลับมาจากฉบับร่างที่บันทึกในเบราว์เซอร์ได้

ชุดทดสอบ Playwright เปิดเว็บจาก production build รันด้วยคำสั่งด้านล่างจากราก repository

```sh
pnpm --filter @safeflow/web exec playwright install chromium
pnpm --filter @safeflow/web test:e2e
```

ชุดทดสอบเปิด TypeScript API ให้โดยปริยาย หากตั้ง `STUDIO_API_TARGET` ให้เปิดตัวจำลองที่ URL นั้นก่อนรันเทสต์

## เปิด Run History

หน้า Run History อ่าน `GET /api/v1/home/runs/{runId}` จาก [Rust pilot](https://github.com/PavaritPramual/safeflow-studio/blob/70d42a4/docs/rust-api.md) ตั้ง `STUDIO_API_TARGET` ให้ชี้ไปที่ Rust API ก่อนเปิดเว็บ

เมื่อเริ่มรอบใหม่ด้วย `POST /api/v1/home/reset` ให้เก็บ `runId` จากผลตอบกลับแล้ววางใน Run History สามารถใช้ลิงก์ `/run-history?runId=...` เปิดรอบเดิมและกด Refresh history เพื่ออ่านเหตุการณ์ล่าสุด API เก็บประวัติในหน่วยความจำของเซิร์ฟเวอร์

ทดสอบกับ Rust pilot ที่เปิดด้วย Core ในสถานะเริ่มต้นของ branch ทดลอง ซึ่งจะตอบ invalid เมื่อยังไม่ได้ตั้งค่าตัวตัดสิน

```powershell
$env:STUDIO_API_TARGET = 'http://127.0.0.1:3001'
$env:RUN_HISTORY_E2E = '1'
pnpm --filter @safeflow/web test:e2e
```
