# Studio · แผน v1.6 · ร่าง P4 ก่อน J2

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

ใช้ [Rust API ของ P3](rust-api.md) ขึ้นไปกับ Experiments เซิร์ฟเวอร์มีรอบปัจจุบันหนึ่งรอบ หน้าเว็บอ่าน snapshot ก่อนส่ง reset พร้อม expectedRunId, resetToken และ requireRequestIds=true ตรวจประวัติและ snapshot อีกครั้งก่อนเปิดให้สั่งงาน หน้า Dashboard ยังคงอ่าน state โดยไม่สร้างรอบ

หากคำตอบ reset หาย ให้ใช้ **Retry reset** ในหน้าเดิม เว็บจะใช้ token และรหัสรอบเดิม หากมีรอบใหม่แทรก เว็บจะแสดงลิงก์รอบที่กู้ได้และสถานะปัจจุบันแบบอ่านอย่างเดียว การรีโหลดหน้าจะล้าง token ที่ค้างอยู่ การรีสตาร์ต API จะล้างข้อมูลในหน่วยความจำ

เว็บส่ง requestId ใหม่ต่อการกระทำ ตรวจคำตอบกับรายการในประวัติตามลำดับเดิมและตรวจ snapshot ล่าสุด หากยืนยันไม่ได้ให้เปิด View history เพื่อตรวจผลก่อนเริ่มรอบใหม่ เว็บไม่ส่งคำสั่งอุปกรณ์ซ้ำอัตโนมัติ

## เปิด Run History

หน้า Run History อ่าน `GET /api/v1/home/runs/{runId}` ตั้ง `STUDIO_API_TARGET` ให้ชี้ไปที่ Rust API ก่อนเปิดเว็บ

ใช้ **View history** จากรอบทดลอง หรือกรอก createdRunId จากผล reset แบบติดตาม (runId สำหรับรุ่นเดิม) ที่ Run History ลิงก์ `/run-history?runId=...` เปิดรอบเดิมได้ขณะ API ยังเก็บรอบนั้นอยู่ กด **Refresh history** เพื่ออ่านอีกครั้ง

**Export JSON** บันทึกข้อมูลทั้งรอบตามที่ตรวจแล้ว ใช้ **Open JSON** เปิดไฟล์ในเบราว์เซอร์แม้ปิด API โดยต้องเปิดหน้าเว็บได้ ไฟล์จะแสดงป้าย Local file · Read-only การเปิดไฟล์ไม่ส่งเนื้อหาไป API และไม่คืนสถานะอุปกรณ์ หากลำดับเสียเว็บจะปฏิเสธไฟล์ ปุ่ม **Close file** กลับไปดูข้อมูลตาม URL

ตาราง Observed แสดงเฉพาะผลที่อ่านได้จริง โดย Not read หมายถึงไม่ได้อ่านใหม่, Unknown หมายถึงอ่านไม่ได้ และ Not recorded หมายถึงประวัติเดิมไม่มีข้อมูลนั้น ตรวจ Decision ร่วมกับ Execution, Device attempts และเหตุที่รอบหยุด แม้กฎอนุญาตและอุปกรณ์ทำงานแล้ว การตรวจ reset หรือจำนวนการเรียกอาจไม่ผ่าน

## วิธีทดสอบบนเว็บ

ใช้ Rust API จากสาขาเดียวกันบนบริการทดสอบแยก เพราะชุดทดสอบจะสร้างรอบและเปลี่ยนสถานะจำลอง ตัวอย่างนี้ใช้พอร์ต 3001 ให้เปลี่ยนตามพอร์ตที่เปิดไว้

```powershell
$env:STUDIO_API_TARGET = 'http://127.0.0.1:3001'
$env:RUN_HISTORY_E2E = '1'
pnpm --filter @safeflow/web test:e2e
```

เมื่อตั้ง `STUDIO_EVIDENCE` เป็นพาธเต็มนอกโฟลเดอร์ผลชั่วคราวของ Playwright จะได้ JSON จาก API จริงหกรอบและตัวอย่างจำลองแยกใน `fixtures` หลังปิด Rust API ให้คง `STUDIO_API_TARGET` เดิมไว้ แล้วทดสอบการเปิดไฟล์อีกครั้ง

```powershell
$env:STUDIO_REOPEN_DIR = $env:STUDIO_EVIDENCE
pnpm --filter @safeflow/web exec playwright test evidence.spec.ts -g "reopen six"
Remove-Item Env:STUDIO_REOPEN_DIR
```

## ทดลองบนเว็บกับ Rust ในสาขา P4

1. ใช้ docker compose up --build -d ที่พอร์ต 3000 และ pnpm dev:web ใน repo เดียวกัน ล้าง STUDIO_API_TARGET หากค้างจากงานก่อน หากใช้ TypeScript เดิมให้ทดสอบเฉพาะสถานะบ้านและตัววาด
2. ที่ Experiments เลือก Start new run แล้ว Open window ส่ง fan.on จะเห็น Denied และ Skipped จากนั้นส่ง ac.off จะเห็น Allowed และ Applied แยกรอบใหม่เพื่อวัด H1 กับ H2 อิสระจากกัน
3. เปิด View history เลือกแถวเพื่อตรวจเหตุผลและสถานะ ก่อนกด Export JSON หากรีสตาร์ตเซิร์ฟเวอร์ ข้อมูลรอบในหน่วยความจำจะหาย
4. ที่ Dashboard เปิด Edit layout เพื่อย้ายอุปกรณ์ เลือก Save layout หรือ Cancel จอแคบมีตำแหน่งเริ่มต้นแยกจากจอกว้าง เก็บตำแหน่งไว้ในเบราว์เซอร์ การเปิดหน้าไม่สร้างรอบ
5. ที่ Rule Editor เลือก State คลิกวางบนกระดาน กำหนด Set initial และวาด Transition ระหว่างสถานะ เปลี่ยนข้อความใน Properties ร่าง v2 คงร่าง v1 เดิมไว้ คำสั่งใน Experiments ยังคงใช้โมเดลใน Rust

ตั้ง STUDIO_EVIDENCE เป็นพาธเต็มนอก repo ก่อนรัน Playwright เพื่อบันทึกภาพและ JSON หกกรณีแยกจากเทสต์ที่ใช้ fixture
