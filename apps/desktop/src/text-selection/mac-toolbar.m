#import <Cocoa/Cocoa.h>

// One main-thread panel. A click belongs to the placement on which it started.
typedef NS_ENUM(int, DSHAction) { DSHNone, DSHTranslate, DSHCopy, DSHClose };
static DSHAction pending;
static NSColor *rgb(unsigned value) {
    return [NSColor colorWithSRGBRed:((value >> 16) & 255) / 255.0
                             green:((value >> 8) & 255) / 255.0 blue:(value & 255) / 255.0 alpha:1];
}

@interface DSHSelectionPanel : NSPanel
@end
@implementation DSHSelectionPanel
- (BOOL)canBecomeKeyWindow { return NO; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

@interface DSHSelectionBar : NSView
@end
@implementation DSHSelectionBar
- (void)drawRect:(NSRect)rect {
    NSBezierPath *outline = [NSBezierPath bezierPathWithRoundedRect:NSInsetRect(self.bounds, .5, .5)
                                                            xRadius:10.5 yRadius:10.5];
    [NSColor.whiteColor setFill];
    [outline fill];
    [rgb(0xe5e6eb) setStroke];
    [outline stroke];
}
@end

@interface DSHSelectionButton : NSButton
@property BOOL hovered;
@property BOOL pressed;
@property(strong) NSTrackingArea *tracking;
- (void)reset;
@end
@implementation DSHSelectionButton
- (BOOL)acceptsFirstMouse:(NSEvent *)event { return YES; }
- (BOOL)acceptsFirstResponder { return NO; }
- (BOOL)needsPanelToBecomeKey { return NO; }
- (BOOL)mouseDownCanMoveWindow { return NO; }
- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (_tracking) [self removeTrackingArea:_tracking];
    _tracking = [[NSTrackingArea alloc] initWithRect:NSZeroRect options:NSTrackingActiveAlways |
        NSTrackingInVisibleRect | NSTrackingMouseEnteredAndExited | NSTrackingEnabledDuringMouseDrag
        owner:self userInfo:nil];
    [self addTrackingArea:_tracking];
}
- (void)reset { _pressed = _hovered = NO; self.needsDisplay = YES; }
- (void)mouseEntered:(NSEvent *)event { _hovered = YES; self.needsDisplay = YES; }
- (void)mouseExited:(NSEvent *)event { _hovered = NO; self.needsDisplay = YES; }
- (void)mouseDown:(NSEvent *)event {
    _pressed = _hovered = YES;
    self.needsDisplay = YES;
}
- (void)mouseUp:(NSEvent *)event {
    BOOL inside = NSPointInRect([self convertPoint:event.locationInWindow fromView:nil], self.bounds);
    if (_pressed && inside) [self sendAction:self.action to:self.target];
    _pressed = NO;
    self.needsDisplay = YES;
}
- (void)submit:(id)sender {
    if (self.window.visible && !pending) pending = (DSHAction)self.tag;
}
- (void)drawRect:(NSRect)dirty {
    BOOL primary = self.tag == DSHTranslate;
    if (primary || _hovered) {
        unsigned fill = primary ? (_hovered ? 0x3f5cf5 : 0x4d6bfe) : (_pressed ? 0xe5e6eb : 0xf2f3f5);
        [rgb(fill) setFill];
        [[NSBezierPath bezierPathWithRoundedRect:self.bounds xRadius:8 yRadius:8] fill];
    }
    NSColor *text = primary ? NSColor.whiteColor : rgb(self.tag == DSHClose && !_hovered ? 0x86909c : 0x4e5969);
    NSDictionary *attrs = @{NSFontAttributeName:self.font, NSForegroundColorAttributeName:text, NSKernAttributeName:@0.2};
    NSSize size = [self.title sizeWithAttributes:attrs];
    [self.title drawAtPoint:NSMakePoint((self.bounds.size.width - size.width) / 2,
                                        (self.bounds.size.height - size.height) / 2) withAttributes:attrs];
}
@end

static DSHSelectionPanel *panel;
static NSArray<DSHSelectionButton *> *buttons;

static DSHSelectionButton *makeButton(DSHAction action) {
    DSHSelectionButton *button = [[DSHSelectionButton alloc] initWithFrame:NSZeroRect];
    button.tag = action;
    button.bordered = NO;
    button.refusesFirstResponder = YES;
    button.font = [NSFont systemFontOfSize:action == DSHClose ? 14 : 13
                                   weight:action == DSHTranslate ? NSFontWeightSemibold : NSFontWeightRegular];
    button.target = button;
    button.action = @selector(submit:);
    if (action == DSHTranslate) {
        button.wantsLayer = YES;
        NSShadow *shadow = [NSShadow new];
        shadow.shadowColor = [rgb(0x4d6bfe) colorWithAlphaComponent:.35];
        shadow.shadowOffset = NSMakeSize(0, -2);
        shadow.shadowBlurRadius = 6;
        button.shadow = shadow;
    }
    return button;
}

static void createPanel(void) {
    NSRect frame = NSMakeRect(0, 0, 190, 42);
    panel = [[DSHSelectionPanel alloc] initWithContentRect:frame
        styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
        backing:NSBackingStoreBuffered defer:NO];
    panel.releasedWhenClosed = NO;
    panel.hidesOnDeactivate = NO;
    panel.becomesKeyOnlyIfNeeded = YES;
    panel.floatingPanel = YES;
    panel.level = NSScreenSaverWindowLevel;
    panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
        NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorIgnoresCycle;
    panel.opaque = NO;
    panel.backgroundColor = NSColor.clearColor;
    panel.hasShadow = YES;
    panel.contentView = [[DSHSelectionBar alloc] initWithFrame:frame];
    buttons = @[makeButton(DSHTranslate), makeButton(DSHCopy), makeButton(DSHClose)];
    for (DSHSelectionButton *button in buttons) [panel.contentView addSubview:button];
}

// Electron's DIP origin is the upper left of the primary display, including on negative-coordinate screens.
int DSHSelectionShow(int x, int y, int width, int height, const char *translate, const char *copy, const char *close) {
    if (!NSThread.isMainThread || !NSApp) return 0;
    NSScreen *primary = NSScreen.screens.firstObject;
    if (!primary) return 0;
    if (!panel) createPanel();
    if (!(panel.styleMask & NSWindowStyleMaskNonactivatingPanel)) return 0;
    pending = DSHNone;
    [panel setFrame:NSMakeRect(x, NSMaxY(primary.frame) - y - height, width, height) display:NO];
    buttons[0].title = @(translate);
    buttons[1].title = @(copy);
    buttons[2].title = @"✕";
    buttons[2].toolTip = @(close);
    CGFloat left = 8;
    for (DSHSelectionButton *button in buttons) {
        [button reset];
        [button setAccessibilityLabel:button.toolTip ?: button.title];
        CGFloat padding = button.tag == DSHTranslate ? 18 : (button.tag == DSHCopy ? 13 : 10);
        CGFloat textWidth = [button.title sizeWithAttributes:@{NSFontAttributeName:button.font, NSKernAttributeName:@0.2}].width;
        CGFloat w = MIN(ceil(textWidth) + 2 * padding, width - left - 8);
        button.frame = NSMakeRect(left, (height - 31) / 2.0, w, 31);
        left += w + 5;
    }
    [panel displayIfNeeded];
    [panel orderFrontRegardless];
    return panel.visible;
}

// The Electron owner drains one action on its main thread. No callback into JS from AppKit.
int DSHSelectionTakeAction(void) {
    DSHAction action = pending;
    pending = DSHNone;
    return action;
}

void DSHSelectionHide(void) {
    pending = DSHNone;
    for (DSHSelectionButton *button in buttons) [button reset];
    if (panel.visible) [panel orderOut:nil];
}

void DSHSelectionClose(void) {
    DSHSelectionHide();
    [panel close];
    panel = nil;
    buttons = nil;
}
