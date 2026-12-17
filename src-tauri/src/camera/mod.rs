//! In-game camera: a photo of the Roblox game window only (not the whole
//! desktop, not other monitors), returned as a JPEG data URL.
//!
//! The game window is drawn with `PrintWindow`, so the overlay on top of it
//! (the phone's own camera UI) is not in the photo. Some GPU setups give
//! `PrintWindow` a black frame; then the game's area of the screen is copied
//! instead, which does include the overlay.

/// Good enough for an in-game photo at about a tenth of the old BMP size.
const JPEG_QUALITY: u8 = 85;

fn to_base64(data: &[u8]) -> String {
    const CHARSET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut result = String::with_capacity(data.len().div_ceil(3) * 4);

    for chunk in data.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = chunk.get(1).copied().unwrap_or(0) as usize;
        let b2 = chunk.get(2).copied().unwrap_or(0) as usize;
        let triple = (b0 << 16) | (b1 << 8) | b2;

        result.push(CHARSET[(triple >> 18) & 0x3F] as char);
        result.push(CHARSET[(triple >> 12) & 0x3F] as char);
        result.push(if chunk.len() > 1 { CHARSET[(triple >> 6) & 0x3F] as char } else { '=' });
        result.push(if chunk.len() > 2 { CHARSET[triple & 0x3F] as char } else { '=' });
    }

    result
}

/// A frame where every pixel is black: what `PrintWindow` returns when it
/// cannot read a hardware-rendered window. Alpha is ignored.
fn is_blank_bgra(pixels: &[u8]) -> bool {
    let (pixels, _) = pixels.as_chunks::<4>();
    pixels.iter().all(|&[b, g, r, _]| b == 0 && g == 0 && r == 0)
}

fn encode_jpeg_data_url(bgra: &[u8], width: u16, height: u16) -> Result<String, String> {
    let mut jpeg = Vec::new();
    jpeg_encoder::Encoder::new(&mut jpeg, JPEG_QUALITY)
        .encode(bgra, width, height, jpeg_encoder::ColorType::Bgra)
        .map_err(|err| format!("Could not encode the photo: {err}"))?;
    Ok(format!("data:image/jpeg;base64,{}", to_base64(&jpeg)))
}

#[cfg(target_os = "windows")]
pub fn capture_screen_base64() -> Result<String, String> {
    let hwnd = win::find_game_window().ok_or("Roblox is not open")?;
    let (bgra, width, height) = win::capture_window(hwnd)?;
    encode_jpeg_data_url(&bgra, width, height)
}

#[cfg(not(target_os = "windows"))]
pub fn capture_screen_base64() -> Result<String, String> {
    Err("Screen capture is only supported on Windows".to_string())
}

#[cfg(target_os = "windows")]
mod win {
    use super::is_blank_bgra;
    use windows::Win32::Foundation::*;
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::UI::WindowsAndMessaging::*;

    /// `PW_CLIENTONLY | PW_RENDERFULLCONTENT`.
    const PRINT_CLIENT_FULL_CONTENT: u32 = 0x1 | 0x2;

    // Declared here instead of through `windows` crate features (it lives
    // behind `Win32_Storage_Xps`): enabling a feature rebuilds that crate,
    // which needs more memory than small build machines have.
    #[link(name = "user32")]
    extern "system" {
        fn PrintWindow(hwnd: HWND, hdc: HDC, flags: u32) -> BOOL;
    }

    fn usable(hwnd: HWND) -> bool {
        unsafe {
            IsWindowVisible(hwnd).as_bool()
                && !IsIconic(hwnd).as_bool()
                && crate::overlay::roblox::is_roblox_window(hwnd.0 as isize)
        }
    }

    /// The game window in front if there is one, otherwise the first visible
    /// Roblox player window.
    pub fn find_game_window() -> Option<HWND> {
        let foreground = unsafe { GetForegroundWindow() };
        if usable(foreground) {
            return Some(foreground);
        }

        unsafe extern "system" fn visit(hwnd: HWND, found: LPARAM) -> BOOL {
            if usable(hwnd) {
                *(found.0 as *mut HWND) = hwnd;
                return FALSE;
            }
            TRUE
        }

        let mut found = HWND::default();
        unsafe {
            let _ = EnumWindows(Some(visit), LPARAM(&mut found as *mut HWND as isize));
        }
        (!found.0.is_null()).then_some(found)
    }

    /// The window's client area as top-down BGRA pixels.
    pub fn capture_window(hwnd: HWND) -> Result<(Vec<u8>, u16, u16), String> {
        unsafe {
            let mut client = RECT::default();
            GetClientRect(hwnd, &mut client).map_err(|_| "Could not read the game window size")?;
            let width = client.right - client.left;
            let height = client.bottom - client.top;
            if width <= 0 || height <= 0 || width > i32::from(u16::MAX) || height > i32::from(u16::MAX) {
                return Err("The game window has no usable size".to_string());
            }
            let mut origin = POINT::default();
            if !ClientToScreen(hwnd, &mut origin).as_bool() {
                return Err("Could not locate the game window".to_string());
            }

            let screen = GetDC(HWND::default());
            if screen.0.is_null() {
                return Err("Failed to get screen DC".to_string());
            }
            let memory = CreateCompatibleDC(screen);
            let bitmap = CreateCompatibleBitmap(screen, width, height);
            if memory.0.is_null() || bitmap.0.is_null() {
                if !bitmap.0.is_null() {
                    let _ = DeleteObject(HGDIOBJ(bitmap.0));
                }
                if !memory.0.is_null() {
                    let _ = DeleteDC(memory);
                }
                ReleaseDC(HWND::default(), screen);
                return Err("Failed to prepare the photo buffer".to_string());
            }
            let previous = SelectObject(memory, HGDIOBJ(bitmap.0));

            let printed = PrintWindow(hwnd, memory, PRINT_CLIENT_FULL_CONTENT).as_bool();
            let mut pixels = read_pixels(memory, bitmap, width, height);
            if !printed || pixels.as_deref().is_none_or(is_blank_bgra) {
                pixels = BitBlt(memory, 0, 0, width, height, screen, origin.x, origin.y, SRCCOPY)
                    .ok()
                    .and_then(|_| read_pixels(memory, bitmap, width, height));
            }

            let _ = SelectObject(memory, previous);
            let _ = DeleteObject(HGDIOBJ(bitmap.0));
            let _ = DeleteDC(memory);
            ReleaseDC(HWND::default(), screen);

            let pixels = pixels.ok_or("Could not copy the game window")?;
            Ok((pixels, width as u16, height as u16))
        }
    }

    unsafe fn read_pixels(memory: HDC, bitmap: HBITMAP, width: i32, height: i32) -> Option<Vec<u8>> {
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut pixels = vec![0u8; width as usize * height as usize * 4];
        let lines = GetDIBits(
            memory,
            bitmap,
            0,
            height as u32,
            Some(pixels.as_mut_ptr().cast()),
            &mut info,
            DIB_RGB_COLORS,
        );
        (lines == height).then_some(pixels)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_the_standard_alphabet() {
        assert_eq!(to_base64(b""), "");
        assert_eq!(to_base64(b"f"), "Zg==");
        assert_eq!(to_base64(b"fo"), "Zm8=");
        assert_eq!(to_base64(b"foo"), "Zm9v");
        assert_eq!(to_base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn black_frames_are_detected_whatever_the_alpha() {
        assert!(is_blank_bgra(&[0, 0, 0, 255, 0, 0, 0, 0]));
        assert!(!is_blank_bgra(&[0, 0, 0, 255, 0, 1, 0, 255]));
    }

    #[test]
    fn photos_are_jpeg_data_urls_and_small() {
        let (width, height) = (320u16, 180u16);
        let bgra: Vec<u8> = (0..usize::from(width) * usize::from(height))
            .flat_map(|i| [(i % 256) as u8, (i / 256 % 256) as u8, 128, 255])
            .collect();
        let url = encode_jpeg_data_url(&bgra, width, height).unwrap();
        assert!(url.starts_with("data:image/jpeg;base64,/9j/"));
        assert!(url.len() < bgra.len());
    }
}
