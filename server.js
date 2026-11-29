const axios = require('axios');
const { wrapper } = require('axios-cookiejar-support');
const { CookieJar } = require('tough-cookie');
const cheerio = require('cheerio');
const express = require('express');
const cors = require('cors');

const CREATOR_NAME = 'Revand Abdurrahman Khadafi';
const TARGET_URL = 'https://tiktokdl.app/';
const PORT = process.env.PORT || 3000;

const MENU_PILIHAN = {
    '1': { kode: '1', label: 'Video MP4 - Without Watermark HD [1]', mode: 'mp4', ekstensi: 'mp4' },
    '2': { kode: '2', label: 'Video MP4 - Without Watermark [2] / Lainnya', mode: 'mp4', ekstensi: 'mp4' },
    '3': { kode: '3', label: 'Audio MP3 - Download MP3 Audio', mode: 'mp3', ekstensi: 'mp3' },
    '4': { kode: '4', label: 'Otomatis (Coba Video HD -> Video Lain -> MP3)', mode: 'auto', ekstensi: 'mp4' }
};

function adalahUrlGambarAtauAset(urlStr, labelStr = '') {
    const gabungan = `${urlStr} ${labelStr}`.toLowerCase();
    return (
        /(\.jpe?g|\.png|\.webp|\.gif|\.svg|\.ico|\.css|\.js)(\?|$|#)/i.test(urlStr) ||
        /(avatar|sc=avatar|cropcenter|\/avt-|profile|thumb|thumbnail|icon|logo|ads|analytics|gtag|facebook|twitter|instagram)/i.test(gabungan)
    );
}

function ekstrakKandidatMedia(htmlAtauData, baseUrl) {
    const daftar = [];
    const seen = new Set();

    const tambahItem = (label, rawUrl, konteks = '') => {
        if (!rawUrl) return;
        const bersih = String(rawUrl)
            .trim()
            .replace(/\\u002F/g, '/')
            .replace(/\\\//g, '/')
            .replace(/&amp;/g, '&');

        if (!bersih || bersih === '#' || bersih.toLowerCase().startsWith('javascript:')) return;

        let urlFinal = bersih;
        try {
            urlFinal = new URL(bersih, baseUrl).href;
        } catch {
            return;
        }

        if (!/^https?:\/\//i.test(urlFinal)) return;

        const labelBersih = (label || 'Download').replace(/\s+/g, ' ').trim();
        if (adalahUrlGambarAtauAset(urlFinal, `${labelBersih} ${konteks}`)) return;

        const key = `${labelBersih}|${urlFinal}`;
        if (seen.has(key)) return;
        seen.add(key);

        daftar.push({
            label: labelBersih,
            url: urlFinal,
            konteks: konteks.trim()
        });
    };

    if (typeof htmlAtauData === 'string') {
        const $ = cheerio.load(htmlAtauData);

        $('a, button, video, source, audio').each((_, el) => {
            const $el = $(el);
            const parentText = $el.parent().text().replace(/\s+/g, ' ').trim().slice(0, 120);
            const label =
                $el.text() ||
                $el.attr('title') ||
                $el.attr('aria-label') ||
                $el.attr('data-label') ||
                $el.attr('download') ||
                'Download';

            const href =
                $el.attr('href') ||
                $el.attr('src') ||
                $el.attr('data-url') ||
                $el.attr('data-href') ||
                $el.attr('data-download') ||
                $el.attr('data-link') ||
                '';

            if (href) {
                tambahItem(label, href, parentText);
            }

            const onclick = $el.attr('onclick') || '';
            const matchOnclick = onclick.match(/https?:\/\/[^\s"'()\\]+/g);
            if (matchOnclick) {
                for (const u of matchOnclick) {
                    tambahItem(label, u, parentText);
                }
            }
        });
    } else if (htmlAtauData && typeof htmlAtauData === 'object') {
        const scanObj = (obj, pathKey = '') => {
            if (!obj) return;
            if (typeof obj === 'string' && /^https?:\/\//i.test(obj)) {
                tambahItem(pathKey || 'JSON Media', obj, pathKey);
                return;
            }
            if (Array.isArray(obj)) {
                obj.forEach((val, idx) => scanObj(val, `${pathKey}[${idx}]`));
                return;
            }
            if (typeof obj === 'object') {
                for (const [k, v] of Object.entries(obj)) {
                    scanObj(v, k);
                }
            }
        };
        scanObj(htmlAtauData);
    }

    return daftar;
}

function urutkanSesuaiPilihan(kandidat, pilihanKode) {
    const isMp3 = (item) => /\b(mp3|audio|music|sound)\b/i.test(`${item.label} ${item.url} ${item.konteks}`);
    const isWithoutWatermark = (item) =>
        /(without\s*watermark|no\s*watermark|watermark\s*free|tanpa\s*watermark)/i.test(`${item.label} ${item.konteks}`) &&
        !isMp3(item);
    const isHd = (item) => /\bhd\b|\[1\]|1080|720/i.test(`${item.label} ${item.konteks}`);
    const isLikelyVideoEndpoint = (item) =>
        /(\.mp4|video|download|dl|stream|play|aweme|tiktokcdn|ttdown)/i.test(`${item.label} ${item.url} ${item.konteks}`) &&
        !isMp3(item);

    const nonMp3 = kandidat.filter((item) => !isMp3(item));
    const wmHd = nonMp3.filter((item) => isWithoutWatermark(item) && isHd(item));
    const wmNonHd = nonMp3.filter((item) => isWithoutWatermark(item) && !isHd(item));
    const videoLain = nonMp3.filter((item) => !isWithoutWatermark(item) && isLikelyVideoEndpoint(item));
    const audioMp3 = kandidat.filter((item) => isMp3(item));

    const beriEkstensi = (arr, ext) => arr.map((item) => ({ ...item, ekstensi: ext }));

    if (pilihanKode === '1') {
        return beriEkstensi([...wmHd, ...wmNonHd, ...videoLain], 'mp4');
    }
    if (pilihanKode === '2') {
        return beriEkstensi([...wmNonHd, ...videoLain, ...wmHd], 'mp4');
    }
    if (pilihanKode === '3') {
        return beriEkstensi(audioMp3, 'mp3');
    }

    return [
        ...beriEkstensi([...wmHd, ...wmNonHd, ...videoLain], 'mp4'),
        ...beriEkstensi(audioMp3, 'mp3')
    ];
}

function validasiBufferMedia(buffer, contentType, ekstensi) {
    if (!buffer || buffer.length < 1024) {
        return { valid: false, alasan: 'Ukuran file terlalu kecil atau kosong.' };
    }

    const ct = (contentType || '').toLowerCase();

    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    const isGif = buffer.subarray(0, 6).toString('ascii').startsWith('GIF8');
    const isHtml = /^\s*<!doctype html|^\s*<html/i.test(buffer.subarray(0, 200).toString('utf8'));

    if (isJpeg || isPng || isGif || ct.startsWith('image/')) {
        return { valid: false, alasan: 'Respons berupa file gambar (bukan video/audio).' };
    }

    if (isHtml || ct.includes('text/html')) {
        return { valid: false, alasan: 'Respons berupa halaman HTML (bukan file media).' };
    }

    if (ekstensi === 'mp4') {
        const headerAscii = buffer.subarray(0, 32).toString('ascii');
        const hasMp4Ftyp = buffer.subarray(4, 8).toString('ascii') === 'ftyp' || headerAscii.includes('ftyp');
        if (!hasMp4Ftyp && !ct.includes('video') && !ct.includes('octet-stream')) {
            return { valid: false, alasan: `Header file tidak dikenali sebagai MP4 valid (Content-Type: ${ct || 'unknown'}).` };
        }
    }

    return { valid: true, alasan: 'OK' };
}

function setHeaderResponsStream(res, contentType, ekstensi) {
    const ct = (contentType || '').toLowerCase();
    const fallback = ekstensi === 'mp3' ? 'audio/mpeg' : 'video/mp4';
    res.setHeader('Content-Type', ct || fallback);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');
    return ct || fallback;
}

async function streamFileKeRes(client, res, mediaUrl, ekstensi) {
    const responStream = await client.get(mediaUrl, {
        responseType: 'stream',
        timeout: 45000,
        maxRedirects: 5
    });

    if (responStream.status >= 400) {
        if (responStream.data && typeof responStream.data.destroy === 'function') {
            responStream.data.destroy();
        }
        return {
            ok: false,
            status: responStream.status,
            error: `Gagal mengunduh file media (HTTP ${responStream.status})`
        };
    }

    res.status(200);
    const contentType = setHeaderResponsStream(res, responStream.headers['content-type'], ekstensi);

    return new Promise((resolve) => {
        const streamData = responStream.data;
        streamData.on('error', (err) => {
            resolve({ ok: false, status: 502, error: `Gagal streaming file media: ${err.message}` });
        });
        streamData.on('end', () => {
            resolve({ ok: true, status: responStream.status, contentType, streamed: true });
        });
        streamData.pipe(res);
    });
}

async function unduhDanValidasiMedia(client, mediaUrl, ekstensi) {
    const responFile = await client.get(mediaUrl, {
        responseType: 'arraybuffer',
        timeout: 45000,
        maxRedirects: 5
    });

    if (responFile.status >= 400) {
        return {
            ok: false,
            status: responFile.status,
            error: `Gagal mengunduh file media (HTTP ${responFile.status})`
        };
    }

    const buffer = Buffer.from(responFile.data);
    const contentType = responFile.headers['content-type'] || '';
    const cek = validasiBufferMedia(buffer, contentType, ekstensi);

    if (!cek.valid) {
        return {
            ok: false,
            status: 422,
            error: cek.alasan
        };
    }

    return {
        ok: true,
        status: responFile.status,
        contentType,
        sizeBytes: buffer.length
    };
}



function buatClientScrape() {
    const jar = new CookieJar();
    const client = wrapper(
        axios.create({
            jar,
            withCredentials: true,
            timeout: 25000,
            validateStatus: () => true,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8',
                'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
                'Referer': TARGET_URL,
                'Origin': 'https://tiktokdl.app'
            }
        })
    );
    return { client, jar };
}

async function prosesTikTokDlApp(tiktokUrl, pilihanKode = '1', scrapeClient = buatClientScrape()) {
    const infoPilihan = MENU_PILIHAN[pilihanKode] || MENU_PILIHAN['1'];
    const { client, jar } = scrapeClient;

    try {
        const halamanAwal = await client.get(TARGET_URL);

        if (halamanAwal.status >= 400) {
            return {
                creator: CREATOR_NAME,
                http_code: halamanAwal.status,
                message: `Gagal mengakses ${TARGET_URL} (status ${halamanAwal.status})`,
                pilihan_angka: infoPilihan.kode,
                format: infoPilihan.mode,
                url_tiktok: tiktokUrl
            };
        }

        const $ = cheerio.load(halamanAwal.data);
        const params = new URLSearchParams();
        let inputTerisi = false;
        let csrfToken = $('meta[name="csrf-token"]').attr('content') || '';

        $('form input').each((_, el) => {
            const nama = $(el).attr('name');
            const tipe = ($(el).attr('type') || '').toLowerCase();
            const nilai = $(el).attr('value') || '';

            if (!nama) return;

            if ((nama.toLowerCase().includes('token') || nama.toLowerCase().includes('csrf')) && nilai && !csrfToken) {
                csrfToken = nilai;
            }

            if (tipe === 'hidden') {
                params.append(nama, nilai);
            } else if (!inputTerisi && (tipe === 'text' || tipe === 'url' || nama.toLowerCase().includes('url') || nama.toLowerCase().includes('link'))) {
                params.append(nama, tiktokUrl);
                inputTerisi = true;
            }
        });

        if (!inputTerisi) {
            params.append('url', tiktokUrl);
        }

        const cookies = await jar.getCookies(TARGET_URL);
        const xsrfCookie = cookies.find((c) => c.key === 'XSRF-TOKEN');
        const xsrfToken = xsrfCookie ? decodeURIComponent(xsrfCookie.value) : '';

        const actionForm = $('form').first().attr('action') || '/';
        const endpointPost = new URL(actionForm, TARGET_URL).href;

        const postHeaders = {
            'Content-Type': 'application/x-www-form-urlencoded'
        };
        if (csrfToken) postHeaders['X-CSRF-TOKEN'] = csrfToken;
        if (xsrfToken) postHeaders['X-XSRF-TOKEN'] = xsrfToken;

        const responPost = await client.post(endpointPost, params.toString(), {
            headers: postHeaders
        });

        if (responPost.status >= 400) {
            return {
                creator: CREATOR_NAME,
                http_code: responPost.status,
                message: `Server ${TARGET_URL} menolak permintaan proses (status ${responPost.status})`,
                pilihan_angka: infoPilihan.kode,
                format: infoPilihan.mode,
                url_tiktok: tiktokUrl
            };
        }

        const semuaKandidat = ekstrakKandidatMedia(responPost.data, TARGET_URL);
        const terurut = urutkanSesuaiPilihan(semuaKandidat, infoPilihan.kode);

        if (!terurut.length) {
            return {
                creator: CREATOR_NAME,
                http_code: 404,
                message: `Link unduhan valid untuk pilihan [${infoPilihan.kode}] (${infoPilihan.label}) tidak ditemukan pada respons server.`,
                pilihan_angka: infoPilihan.kode,
                format: infoPilihan.mode,
                url_tiktok: tiktokUrl
            };
        }

        let gagalTerakhir = null;
        for (const kandidat of terurut) {
            const hasilUnduh = await unduhDanValidasiMedia(client, kandidat.url, kandidat.ekstensi);
            if (hasilUnduh.ok) {
                return {
                    creator: CREATOR_NAME,
                    http_code: 200,
                    message: `Sukses mengunduh file .${kandidat.ekstensi} valid (${kandidat.label}).`,
                    sumber: TARGET_URL,
                    url_tiktok: tiktokUrl,
                    pilihan_angka: infoPilihan.kode,
                    format: kandidat.ekstensi,
                    opsi_terpilih: kandidat.label,
                    download_url: kandidat.url,
                    file_size_bytes: hasilUnduh.sizeBytes
                };
            }
            gagalTerakhir = hasilUnduh;
        }

        return {
            creator: CREATOR_NAME,
            http_code: gagalTerakhir ? gagalTerakhir.status : 422,
            message: gagalTerakhir ? gagalTerakhir.error : `Gagal mengunduh file untuk pilihan [${infoPilihan.kode}].`,
            pilihan_angka: infoPilihan.kode,
            format: infoPilihan.mode,
            url_tiktok: tiktokUrl
        };
    } catch (err) {
        return {
            creator: CREATOR_NAME,
            http_code: err.response ? err.response.status : 500,
            message: `Terjadi kesalahan: ${err.message}`,
            sumber: TARGET_URL,
            url_tiktok: tiktokUrl,
            pilihan_angka: infoPilihan.kode,
            format: infoPilihan.mode
        };
    }
}

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

app.get('/api/health', (req, res) => {
    res.json({
        ok: true,
        creator: CREATOR_NAME,
        http_code: 200,
        message: 'Backend scraper aktif dan siap melayani permintaan media.'
    });
});

app.post('/api/download', async (req, res) => {
    const { url, pilihan, stream } = req.body || {};
    if (!url || !url.includes('tiktok.com')) {
        return res.status(400).json({
            creator: CREATOR_NAME,
            http_code: 400,
            message: 'URL tidak valid. Masukkan link dari tiktok.com atau vt.tiktok.com.'
        });
    }

    try {
        const scrapeClient = buatClientScrape();
        const hasil = await prosesTikTokDlApp(url.trim(), String(pilihan || '1'), scrapeClient);

        const statusCode = hasil.http_code >= 100 && hasil.http_code < 600 ? hasil.http_code : 200;

        if (stream === true && statusCode === 200 && hasil.download_url) {
            const hasilStream = await streamFileKeRes(scrapeClient.client, res, hasil.download_url, hasil.format);

            if (!hasilStream.ok) {
                if (!res.headersSent) {
                    return res.status(hasilStream.status).json({
                        creator: CREATOR_NAME,
                        http_code: hasilStream.status,
                        message: hasilStream.error,
                        url_tiktok: url.trim(),
                        pilihan_angka: hasil.pilihan_angka,
                        format: hasil.format
                    });
                }
            }

            return;
        }

        return res.status(statusCode).json(hasil);
    } catch (err) {
        const statusCode = err.response ? err.response.status : 500;
        return res.status(statusCode).json({
            creator: CREATOR_NAME,
            http_code: statusCode,
            message: `Terjadi kesalahan: ${err.message}`
        });
    }
});

app.listen(PORT, () => {
    console.log(`Server aktif di http://localhost:${PORT}`);
    console.log(`Buka UI di http://localhost:${PORT}/tiktokdl.html`);
});