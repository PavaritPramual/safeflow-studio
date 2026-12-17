# Studio · แผน v1.5

เว็บรอบ 0.3.0 ใช้ English console สี่หน้า ธีมสว่างเริ่มต้นและ Dark รองรับคีย์บอร์ดและจอเล็ก ใช้ไอคอนร่วมกับข้อความ UI ที่ไม่มีข้อมูลแสดงสถานะจริง ไม่แสดงเมนูว่าง

- Dashboard อ่านบ้านโดยไม่เริ่มรอบ รีเฟรชเมื่อมองเห็นทุก 3 วินาที ระบุเวลาล่าสุดและสถานะการเชื่อมต่อ บันทึกตำแหน่งแยกจากโมเดล ข้อความละเมิดใช้ผลที่ Core ยืนยันเท่านั้น
- Rule Editor เก็บร่างในเบราว์เซอร์ สำรอง v1 ก่อนย้ายข้อมูล วาดตำแหน่งเริ่มต้น ลูกศร และแยกแผง Properties
- Experiments เริ่มรอบโดยผู้ใช้ ส่งเหตุการณ์ภายนอกและคำสั่งควบคุมพร้อม expectedRunId และ requestId ตรวจผลจริงและประวัติก่อนแสดงผลสำเร็จ
- Run History แสดงลำดับ เวลา เหตุผล สถานะเดิม ผลทำนายและสถานะที่อ่านกลับ รองรับลิงก์ runId และ Export JSON

Add device และ Create device type เลื่อนไปหลังเส้นทางวิจัยหลัก การเชื่อมร่างกับ Core อยู่ระยะ 0.5.0 ดู [แผนส่งมอบ](implementation-plan.md)

## เปิดและทดสอบ

เปิด backend ด้วย `pnpm start` และเปิดเว็บด้วย `pnpm dev:web` หน้าเว็บจะเรียก API เดียวกันผ่าน Vite proxy ที่ชี้ไปยังพอร์ต 3000 หากใช้พอร์ตเดิมของ compose.rust.yaml ให้เปิด Rust API และตั้งตัวแปร `STUDIO_API_TARGET` เป็น `http://127.0.0.1:3001` ก่อนเริ่มเว็บ เมื่อ deploy ไฟล์จาก `vite build` ให้ตั้ง reverse proxy สำหรับ `/api` และตั้งเว็บเซิร์ฟเวอร์ให้ส่ง `index.html` สำหรับเส้นทางหน้า Studio

เปิด Dashboard แล้วตรวจค่าที่อ่านจาก API กด Refresh และเทียบกับ `GET /api/v1/home/state` เมื่อการเชื่อมต่อขาด ให้ตรวจว่าหน้าเว็บแสดงข้อความและลองใหม่ได้ หลังสลับไป Rule Editor ควรเพิ่มสถานะ กำหนดสถานะเริ่มต้น และเปิดกลับมาจากฉบับร่างที่บันทึกในเบราว์เซอร์ได้

ชุดทดสอบ Playwright เปิดเว็บจาก production build รันด้วยคำสั่งด้านล่างจากราก repository

```sh
pnpm --filter @safeflow/web exec playwright install chromium
pnpm --filter @safeflow/web test:e2e
```

คำสั่งสองบรรทัดนี้ทดสอบฐาน TypeScript เดิมเท่านั้นเมื่อไม่ตั้งตัวแปรและพอร์ต 3000 ว่าง สำหรับ Rust ให้ใช้ [ชุดเต็ม](test-plan.md#rust-checks) หากตั้ง `STUDIO_API_TARGET` ให้เปิดตัวจำลองที่ URL นั้นก่อนรันเทสต์

## เริ่มรอบและเปิดประวัติ

เมื่อเปิดเว็บโดยชี้ไปที่ Rust API ให้เข้า **Experiments** แล้วกด **Start new run** กดเปิดหรือปิดหน้าต่างตามต้องการ แล้วใช้ **View history** เปิดรอบที่เพิ่งทดลอง หากต้องการหลายรอบให้เก็บลิงก์ของแต่ละรอบก่อนเริ่มรอบใหม่

ใช้ [Rust API ที่รองรับรหัสคำขอ](https://github.com/PavaritPramual/safeflow-studio/blob/28f14cc/docs/rust-api.md) ในการทดลอง เซิร์ฟเวอร์มีรอบปัจจุบันหนึ่งรอบ หน้า Experiments เริ่มด้วย `requireRequestIds: true` แล้วส่ง `expectedRunId` ของรอบและ `requestId` ใหม่ต่อหนึ่งเหตุการณ์ อ่านประวัติกลับเพื่อตรวจรหัสคำขอ ลำดับ และสถานะที่บันทึก หากอีกเครื่องเริ่มรอบใหม่ API ตอบ 409 ก่อนเขียน หน้าเดิมจะปิดปุ่มเหตุการณ์ ผู้ทดลองยังเปิดประวัติเดิมหรือเริ่มรอบใหม่ได้

## เปิด Run History

หน้า Run History อ่าน `GET /api/v1/home/runs/{runId}` จาก [Rust pilot](https://github.com/PavaritPramual/safeflow-studio/blob/28f14cc/docs/rust-api.md) ตั้ง `STUDIO_API_TARGET` ให้ชี้ไปที่ Rust API ก่อนเปิดเว็บ

เมื่อเริ่มรอบใหม่ด้วย `POST /api/v1/home/reset` ให้เก็บ `runId` จากผลตอบกลับแล้ววางใน Run History สามารถใช้ลิงก์ `/run-history?runId=...` เปิดรอบเดิมและกด Refresh history เพื่ออ่านเหตุการณ์ล่าสุด API เก็บประวัติในหน่วยความจำของเซิร์ฟเวอร์

## วิธีทดสอบบนเว็บ

หากต้องการทำซ้ำการทดสอบเดิมที่ 28f14cc ด้วยพอร์ต 3001 ให้ เปิดด้วย docker compose -f compose.rust.yaml up --build -d กำหนด STUDIO_API_TARGET ก่อนเปิดเว็บ ทั้ง server และ preview ต้องใช้ปลายทางเดียวกัน

```powershell
$env:STUDIO_API_TARGET = 'http://127.0.0.1:3001'
$env:RUN_HISTORY_E2E = '1'
pnpm --filter @safeflow/web test:e2e
```

## ทดลองบนเว็บกับ Rust ใน dev

1. ใช้ docker compose up --build -d ที่พอร์ต 3000 และ pnpm dev:web ใน repo เดียวกัน ล้าง STUDIO_API_TARGET หากค้างจากงานก่อน หากใช้ TypeScript เดิมให้ทดสอบเฉพาะสถานะบ้านและตัววาด
2. ที่ Experiments เลือก Start new run แล้ว Open window ส่ง fan.on จะเห็น Denied และ Skipped จากนั้นส่ง ac.off จะเห็น Allowed และ Applied แยกรอบใหม่เพื่อวัด H1 กับ H2 อิสระจากกัน
3. เปิด View history เลือกแถวเพื่อตรวจเหตุผลและสถานะ ก่อนกด Export JSON หากรีสตาร์ตเซิร์ฟเวอร์ ข้อมูลรอบในหน่วยความจำจะหาย
4. ที่ Dashboard เปิด Edit layout เพื่อย้ายอุปกรณ์ เลือก Save layout หรือ Cancel จอแคบมีตำแหน่งเริ่มต้นแยกจากจอกว้าง เก็บตำแหน่งไว้ในเบราว์เซอร์ การเปิดหน้าไม่สร้างรอบ
5. ที่ Rule Editor เลือก State คลิกวางบนกระดาน กำหนด Set initial และวาด Transition ระหว่างสถานะ เปลี่ยนข้อความใน Properties ร่าง v2 คงร่าง v1 เดิมไว้ คำสั่งใน Experiments ยังคงใช้โมเดลใน Rust

ตั้ง STUDIO_EVIDENCE เป็นพาธเต็มนอก repo ก่อนรัน Playwright เพื่อบันทึกภาพและ JSON หกกรณีแยกจากเทสต์ที่ใช้ fixture
