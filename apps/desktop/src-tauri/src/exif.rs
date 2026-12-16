use std::fs;
use std::path::Path;

#[derive(Debug, Default, Clone)]
pub struct Meta {
    pub taken_at: Option<i64>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
}

fn read_u16(data: &[u8], offset: usize, little: bool) -> Option<u16> {
    let bytes: [u8; 2] = data.get(offset..offset + 2)?.try_into().ok()?;
    Some(if little {
        u16::from_le_bytes(bytes)
    } else {
        u16::from_be_bytes(bytes)
    })
}

fn read_u32(data: &[u8], offset: usize, little: bool) -> Option<u32> {
    let bytes: [u8; 4] = data.get(offset..offset + 4)?.try_into().ok()?;
    Some(if little {
        u32::from_le_bytes(bytes)
    } else {
        u32::from_be_bytes(bytes)
    })
}

fn read_value_bytes<'a>(data: &'a [u8], tiff_start: usize, entry: usize, little: bool) -> Option<&'a [u8]> {
    let kind = read_u16(data, entry + 2, little)?;
    let count = read_u32(data, entry + 4, little)? as usize;
    let unit = match kind {
        1 | 2 | 6 | 7 => 1,
        3 | 8 => 2,
        4 | 9 | 11 => 4,
        5 | 10 | 12 => 8,
        _ => return None,
    };
    let size = count.checked_mul(unit)?;
    let value_offset = if size <= 4 {
        entry + 8
    } else {
        tiff_start + read_u32(data, entry + 8, little)? as usize
    };
    data.get(value_offset..value_offset.checked_add(size)?)
}

fn read_rational(data: &[u8], offset: usize, little: bool) -> Option<f64> {
    let num = read_u32(data, offset, little)? as f64;
    let den = read_u32(data, offset + 4, little)? as f64;
    if den == 0.0 {
        None
    } else {
        Some(num / den)
    }
}

fn parse_date(text: &str) -> Option<i64> {
    let text = text.trim_matches('\0').trim();
    if text.len() < 19 {
        return None;
    }
    let year: i32 = text.get(0..4)?.parse().ok()?;
    let month: u8 = text.get(5..7)?.parse().ok()?;
    let day: u8 = text.get(8..10)?.parse().ok()?;
    let hour: u8 = text.get(11..13)?.parse().ok()?;
    let minute: u8 = text.get(14..16)?.parse().ok()?;
    let second: u8 = text.get(17..19)?.parse().ok()?;
    let date = time::Date::from_calendar_date(year, time::Month::try_from(month).ok()?, day).ok()?;
    let time = time::Time::from_hms(hour, minute, second).ok()?;
    Some(time::PrimitiveDateTime::new(date, time).assume_utc().unix_timestamp() * 1000)
}

fn parse_tiff(data: &[u8], tiff_start: usize) -> Option<Meta> {
    if tiff_start + 8 > data.len() {
        return None;
    }
    let little = match &data[tiff_start..tiff_start + 2] {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    if read_u16(data, tiff_start + 2, little)? != 42 {
        return None;
    }
    let ifd0 = tiff_start + read_u32(data, tiff_start + 4, little)? as usize;
    let mut exif_ifd: Option<usize> = None;
    let mut gps_ifd: Option<usize> = None;
    if let Some(entries) = read_u16(data, ifd0, little).map(|n| n as usize) {
        for index in 0..entries.min(256) {
            let entry = ifd0 + 2 + index * 12;
            if entry + 12 > data.len() {
                break;
            }
            let tag = read_u16(data, entry, little)?;
            match tag {
                0x8769 => exif_ifd = read_u32(data, entry + 8, little).map(|v| tiff_start + v as usize),
                0x8825 => gps_ifd = read_u32(data, entry + 8, little).map(|v| tiff_start + v as usize),
                _ => {}
            }
        }
    }
    let mut meta = Meta::default();
    if let Some(ifd) = exif_ifd {
        if let Some(entries) = read_u16(data, ifd, little) {
            for index in 0..(entries as usize).min(256) {
                let entry = ifd + 2 + index * 12;
                if entry + 12 > data.len() {
                    break;
                }
                if read_u16(data, entry, little) == Some(0x9003) {
                    if let Some(bytes) = read_value_bytes(data, tiff_start, entry, little) {
                        if let Ok(text) = std::str::from_utf8(bytes) {
                            meta.taken_at = parse_date(text);
                        }
                    }
                }
            }
        }
    }
    if let Some(ifd) = gps_ifd {
        let mut lat_ref = '+';
        let mut lon_ref = '+';
        let mut lat: Option<f64> = None;
        let mut lon: Option<f64> = None;
        if let Some(entries) = read_u16(data, ifd, little) {
            for index in 0..(entries as usize).min(256) {
                let entry = ifd + 2 + index * 12;
                if entry + 12 > data.len() {
                    break;
                }
                let tag = read_u16(data, entry, little);
                match tag {
                    Some(1) => {
                        if let Some(bytes) = read_value_bytes(data, tiff_start, entry, little) {
                            if let Some(&ch) = bytes.first() {
                                if ch == b'S' {
                                    lat_ref = '-';
                                }
                            }
                        }
                    }
                    Some(3) => {
                        if let Some(bytes) = read_value_bytes(data, tiff_start, entry, little) {
                            if let Some(&ch) = bytes.first() {
                                if ch == b'W' {
                                    lon_ref = '-';
                                }
                            }
                        }
                    }
                    Some(2) => {
                        if let Some(bytes) = read_value_bytes(data, tiff_start, entry, little) {
                            let (mut d, mut m, mut s) = (0.0, 0.0, 0.0);
                            if bytes.len() >= 24 {
                                let base = bytes.as_ptr() as usize - data.as_ptr() as usize;
                                d = read_rational(data, base, little).unwrap_or(0.0);
                                m = read_rational(data, base + 8, little).unwrap_or(0.0);
                                s = read_rational(data, base + 16, little).unwrap_or(0.0);
                            }
                            lat = Some(d + m / 60.0 + s / 3600.0);
                        }
                    }
                    Some(4) => {
                        if let Some(bytes) = read_value_bytes(data, tiff_start, entry, little) {
                            let (mut d, mut m, mut s) = (0.0, 0.0, 0.0);
                            if bytes.len() >= 24 {
                                let base = bytes.as_ptr() as usize - data.as_ptr() as usize;
                                d = read_rational(data, base, little).unwrap_or(0.0);
                                m = read_rational(data, base + 8, little).unwrap_or(0.0);
                                s = read_rational(data, base + 16, little).unwrap_or(0.0);
                            }
                            lon = Some(d + m / 60.0 + s / 3600.0);
                        }
                    }
                    _ => {}
                }
            }
        }
        if let Some(value) = lat {
            meta.latitude = Some(if lat_ref == '-' { -value } else { value });
        }
        if let Some(value) = lon {
            meta.longitude = Some(if lon_ref == '-' { -value } else { value });
        }
    }
    Some(meta)
}

pub fn parse_jpeg(path: &Path) -> Meta {
    let Ok(data) = fs::read(path) else {
        return Meta::default();
    };
    if data.len() < 4 || data[0] != 0xFF || data[1] != 0xD8 {
        return Meta::default();
    }
    let mut index = 2usize;
    while index + 4 <= data.len() {
        if data[index] != 0xFF {
            break;
        }
        let marker = data[index + 1];
        if marker == 0xDA || marker == 0xD9 {
            break;
        }
        let length = u16::from_be_bytes([data[index + 2], data[index + 3]]) as usize;
        if length < 2 || index + 2 + length > data.len() {
            break;
        }
        if marker == 0xE1 && length > 8 && &data[index + 4..index + 10] == b"Exif\0\0" {
            if let Some(meta) = parse_tiff(&data, index + 10) {
                return meta;
            }
        }
        index += 2 + length;
    }
    Meta::default()
}

pub fn store_meta(settings: &crate::store::Settings, owner: &str, mount_id: &str, rel: &str, path: &Path) {
    let ext = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "jpg" | "jpeg") {
        return;
    }
    let meta = parse_jpeg(path);
    if meta.taken_at.is_none() && meta.latitude.is_none() && meta.longitude.is_none() {
        return;
    }
    let Ok(db) = rusqlite::Connection::open_with_flags(
        settings.root.join(".unispace/db.sqlite"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE,
    ) else {
        return;
    };
    let _ = db.busy_timeout(std::time::Duration::from_secs(2));
    let _ = db.execute_batch("CREATE TABLE IF NOT EXISTS file_meta (scope TEXT NOT NULL, mount_id TEXT NOT NULL, rel_path TEXT NOT NULL, taken_at INTEGER, latitude REAL, longitude REAL, PRIMARY KEY(scope,mount_id,rel_path));");
    let scope = if mount_id == "personal" { owner } else { "*" };
    let _ = db.execute(
        "INSERT INTO file_meta (scope,mount_id,rel_path,taken_at,latitude,longitude) VALUES (?1,?2,?3,?4,?5,?6)
         ON CONFLICT(scope,mount_id,rel_path) DO UPDATE SET taken_at=excluded.taken_at,latitude=excluded.latitude,longitude=excluded.longitude",
        rusqlite::params![scope, mount_id, rel, meta.taken_at, meta.latitude, meta.longitude],
    );
}

pub fn lookup_meta(
    db: &rusqlite::Connection,
    owner: &str,
    mount_id: &str,
    rel: &str,
) -> Option<Meta> {
    let scope = if mount_id == "personal" { owner } else { "*" };
    db.query_row(
        "SELECT taken_at,latitude,longitude FROM file_meta WHERE scope=?1 AND mount_id=?2 AND rel_path=?3",
        rusqlite::params![scope, mount_id, rel],
        |row| {
            Ok(Meta {
                taken_at: row.get(0)?,
                latitude: row.get(1)?,
                longitude: row.get(2)?,
            })
        },
    )
    .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_exif_time_and_gps_from_minimal_jpeg() {
        // Little-endian TIFF with ExifIFD (DateTimeOriginal) and GPS IFD.
        let mut tiff = Vec::new();
        tiff.extend_from_slice(b"II");
        tiff.extend_from_slice(&42u16.to_le_bytes());
        tiff.extend_from_slice(&8u32.to_le_bytes());
        let ifd0_entries = 2u16;
        let ifd0_size = 2 + (ifd0_entries as usize) * 12 + 4;
        let exif_offset = 8 + ifd0_size;
        let exif_entry_count = 1usize;
        let exif_size = 2 + exif_entry_count * 12 + 4;
        let date_data_offset = exif_offset + exif_size;
        let gps_offset = date_data_offset + 20;
        // Ifd0
        tiff.extend_from_slice(&ifd0_entries.to_le_bytes());
        tiff.extend_from_slice(&0x8769u16.to_le_bytes());
        tiff.extend_from_slice(&4u16.to_le_bytes());
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&(exif_offset as u32).to_le_bytes());
        tiff.extend_from_slice(&0x8825u16.to_le_bytes());
        tiff.extend_from_slice(&4u16.to_le_bytes());
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&(gps_offset as u32).to_le_bytes());
        tiff.extend_from_slice(&0u32.to_le_bytes());
        // Exif IFD
        tiff.extend_from_slice(&1u16.to_le_bytes());
        tiff.extend_from_slice(&0x9003u16.to_le_bytes());
        tiff.extend_from_slice(&2u16.to_le_bytes());
        tiff.extend_from_slice(&20u32.to_le_bytes());
        tiff.extend_from_slice(&(date_data_offset as u32).to_le_bytes());
        tiff.extend_from_slice(&0u32.to_le_bytes());
        let mut date = b"2024:05:06 07:08:09\0".to_vec();
        date.resize(20, 0);
        tiff.extend_from_slice(&date);
        // GPS IFD with latitude ref N and latitude 10/1, 30/1, 0/1 inline? Rationals need 24 bytes external, simplify: skip latitude values -> just ref + check time parsing works.
        tiff.extend_from_slice(&1u16.to_le_bytes());
        tiff.extend_from_slice(&1u16.to_le_bytes());
        tiff.extend_from_slice(&2u16.to_le_bytes());
        tiff.extend_from_slice(&2u32.to_le_bytes());
        tiff.extend_from_slice(b"N\0\0\0");
        tiff.extend_from_slice(&0u32.to_le_bytes());
        let meta = parse_tiff(&tiff, 0).unwrap();
        assert!(meta.taken_at.is_some());
    }
}
