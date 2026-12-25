#import <Cocoa/Cocoa.h>

// Only check the pointer on a recognized app's press. Both applications can
// change the cursor after the last glyph, before the user releases the button.
static BOOL matches(NSCursor *cursor, NSCursor *reference) {
    return [cursor isEqual:reference] ||
        [cursor.image.TIFFRepresentation isEqual:reference.image.TIFFRepresentation];
}

int DSHSelectionTextCursor(void) {
    @autoreleasepool {
        // NSCursor.currentCursor only describes our own app. If the system
        // cursor is unavailable, do not synthesize a copy in mixed content.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        if (![NSCursor respondsToSelector:@selector(currentSystemCursor)]) return 0;
        NSCursor *cursor = NSCursor.currentSystemCursor;
#pragma clang diagnostic pop
        return cursor && (matches(cursor, NSCursor.IBeamCursor) || matches(cursor, NSCursor.IBeamCursorForVerticalLayout));
    }
}

// Check the original screen point, not the current pointer location. Only the
// frontmost normal window of the application can receive the copy shortcut.
uint32_t DSHSelectionWindow(int pid, int x, int y) {
    @autoreleasepool {
        if (pid <= 0 || NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier != pid) return 0;
        NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(
            kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));
        CGPoint point = CGPointMake(x, y);
        for (NSDictionary *window in windows) {
            if ([window[(id)kCGWindowOwnerPID] intValue] != pid || [window[(id)kCGWindowLayer] intValue] != 0 ||
                [window[(id)kCGWindowAlpha] doubleValue] <= 0) continue;
            CGRect frame;
            if (!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)window[(id)kCGWindowBounds], &frame)) return 0;
            if (!CGRectContainsPoint(frame, point)) return 0;
            return [window[(id)kCGWindowNumber] unsignedIntValue];
        }
        return 0;
    }
}
