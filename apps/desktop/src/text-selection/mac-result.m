#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

// The Electron main thread owns one result panel. The isolated WebKit page has no Node access.
@interface DSHResultView : WKWebView
@end
@implementation DSHResultView
- (BOOL)acceptsFirstMouse:(NSEvent *)event { return YES; }
- (BOOL)needsPanelToBecomeKey { return NO; }
- (BOOL)acceptsFirstResponder { return NO; }
@end

typedef void (^DSHReply)(id, NSString *);
@interface DSHResultPanel : NSPanel <WKScriptMessageHandlerWithReply, WKNavigationDelegate>
@property(strong) DSHResultView *page;
@property(strong) NSMutableArray<NSString *> *actions;
@property(strong) NSMutableDictionary<NSNumber *, DSHReply> *replies;
@property(copy) NSString *pendingLocale;
@property(copy) NSString *pendingResult;
@property(copy) NSString *taken;
@property BOOL loaded;
@property BOOL failed;
@property NSPoint placed;
@property NSRect grip;
- (void)deliver:(NSString *)packet;
- (void)cancelActions;
@end

@implementation DSHResultPanel
- (BOOL)canBecomeKeyWindow { return NO; }
- (BOOL)canBecomeMainWindow { return NO; }
- (void)sendEvent:(NSEvent *)event {
    if (event.type == NSEventTypeLeftMouseDown && NSPointInRect(event.locationInWindow, self.grip)) {
        [self performWindowDragWithEvent:event];
        return;
    }
    [super sendEvent:event];
}
- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action
 decisionHandler:(void (^)(WKNavigationActionPolicy))handler {
    BOOL allow = !self.loaded && action.targetFrame.isMainFrame && [action.request.URL.absoluteString isEqualToString:@"about:blank"];
    handler(allow ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    self.loaded = YES;
    if (self.pendingLocale) [self deliver:self.pendingLocale];
    if (self.pendingResult) [self deliver:self.pendingResult];
    self.pendingLocale = self.pendingResult = nil;
}
- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    self.failed = YES;
}
- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    self.failed = YES;
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView { self.failed = YES; }
- (void)deliver:(NSString *)packet {
    // Keep selected text and provider output separate from executable script.
    __weak DSHResultPanel *owner = self;
    [self.page callAsyncJavaScript:@"window.deliverSelection(JSON.parse(packet))"
                        arguments:@{@"packet": packet} inFrame:nil inContentWorld:WKContentWorld.pageWorld
                completionHandler:^(id value, NSError *error) { if (error) owner.failed = YES; }];
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message
                replyHandler:(void (^)(id, NSString *))reply {
    if (message.webView != self.page || !message.frameInfo.isMainFrame || ![message.body isKindOfClass:NSArray.class]) {
        reply(@NO, nil);
        return;
    }
    NSArray *args = message.body;
    if ([message.name isEqualToString:@"grip"]) {
        if (args.count == 4 && [args[0] isKindOfClass:NSNumber.class] && [args[1] isKindOfClass:NSNumber.class]
                && [args[2] isKindOfClass:NSNumber.class] && [args[3] isKindOfClass:NSNumber.class]) {
            self.grip = NSMakeRect([args[0] doubleValue], self.frame.size.height - [args[1] doubleValue],
                                    [args[2] doubleValue], [args[3] doubleValue]);
        }
        reply(@YES, nil);
        return;
    }
    if (!self.visible || args.count != 2 || self.replies.count >= 32 || ![NSJSONSerialization isValidJSONObject:args]) {
        reply(@NO, nil);
        return;
    }
    static uint32_t serial;
    NSNumber *key = @(++serial);
    NSData *data = [NSJSONSerialization dataWithJSONObject:@[key, args[0], args[1]] options:0 error:nil];
    if (!data || data.length > 512) { reply(@NO, nil); return; }
    self.replies[key] = [reply copy];
    [self.actions addObject:[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]];
}
- (void)cancelActions {
    [self.actions removeAllObjects];
    self.taken = nil;
    NSArray *pending = self.replies.allValues;
    [self.replies removeAllObjects];
    for (DSHReply reply in pending) reply(@NO, nil);
}
@end

static DSHResultPanel *result;
int DSHResultOpen(const char *html, const char *bridge) {
    if (!NSThread.isMainThread || !NSApp || !html || !bridge || result) return 0;
    NSRect frame = NSMakeRect(0, 0, 463, 300);
    DSHResultPanel *p = [[DSHResultPanel alloc] initWithContentRect:frame
        styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
        backing:NSBackingStoreBuffered defer:NO];
    if (!p || !(p.styleMask & NSWindowStyleMaskNonactivatingPanel)) return 0;
    p.releasedWhenClosed = NO;
    p.hidesOnDeactivate = NO;
    p.becomesKeyOnlyIfNeeded = YES;
    p.floatingPanel = YES;
    p.level = NSScreenSaverWindowLevel;
    p.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
        NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorIgnoresCycle;
    p.opaque = NO;
    p.backgroundColor = NSColor.clearColor;
    p.hasShadow = YES;
    p.actions = [NSMutableArray array];
    p.replies = [NSMutableDictionary dictionary];
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    WKUserContentController *scripts = config.userContentController;
    [scripts addUserScript:[[WKUserScript alloc] initWithSource:@(bridge) injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                               forMainFrameOnly:YES]];
    for (NSString *name in @[@"action", @"grip"]) {
        [scripts addScriptMessageHandlerWithReply:p contentWorld:WKContentWorld.pageWorld name:name];
    }
    p.page = [[DSHResultView alloc] initWithFrame:frame configuration:config];
    p.page.navigationDelegate = p;
    p.page.underPageBackgroundColor = NSColor.clearColor;
    p.page.wantsLayer = YES;
    p.page.layer.cornerRadius = 10;
    p.page.layer.masksToBounds = YES;
    p.contentView = p.page;
    result = p;
    [p.page loadHTMLString:@(html) baseURL:nil];
    return 1;
}

void DSHResultResetAnchor(void) { result.placed = result.frame.origin; }

int DSHResultShow(int x, int y, int w, int h) {
    NSScreen *primary = NSScreen.screens.firstObject;
    if (!result || !primary || result.failed) return 0;
    [result cancelActions];
    NSRect frame = result.frame;
    if (!result.visible || NSEqualPoints(frame.origin, result.placed)) {
        frame = NSMakeRect(x, NSMaxY(primary.frame) - y - h, w, h);
        result.placed = frame.origin;
    } else {
        // Keep a dragged result on its current display even after the work area shrinks.
        NSRect area = (result.screen ?: primary).visibleFrame;
        frame.origin.x = MAX(NSMinX(area), MIN(frame.origin.x, NSMaxX(area) - frame.size.width));
        frame.origin.y = MAX(NSMinY(area), MIN(frame.origin.y, NSMaxY(area) - frame.size.height));
    }
    NSRect grip = result.grip;
    grip.origin.y += frame.size.height - result.frame.size.height;
    result.grip = grip;
    [result setFrame:frame display:NO];
    [result orderFrontRegardless];
    return result.visible;
}

int DSHResultContains(int x, int y) {
    NSScreen *primary = NSScreen.screens.firstObject;
    if (!result.visible || !primary) return 0;
    NSRect frame = result.frame;
    frame.origin.y = NSMaxY(primary.frame) - NSMaxY(frame);
    return NSPointInRect(NSMakePoint(x, y), frame);
}

void DSHResultSend(int locale, const char *packet) {
    if (!result || result.failed || !packet) return;
    if (result.loaded) [result deliver:@(packet)];
    else if (locale) result.pendingLocale = @(packet);
    else result.pendingResult = @(packet);
}

// The caller copies the string synchronously before the next poll.
const char *DSHResultTake(void) {
    if (result.failed) return "failed";
    if (!result.actions.count) return NULL;
    result.taken = result.actions.firstObject;
    [result.actions removeObjectAtIndex:0];
    return result.taken.UTF8String;
}
void DSHResultReply(uint32_t key, int ok) {
    DSHReply reply = result.replies[@(key)];
    if (!reply) return;
    [result.replies removeObjectForKey:@(key)];
    reply(@(ok != 0), nil);
}
void DSHResultHide(void) {
    if (result.visible) [result orderOut:nil];
    [result cancelActions];
    result.pendingResult = nil;
}
void DSHResultClose(void) {
    DSHResultHide();
    [result.page.configuration.userContentController removeAllScriptMessageHandlers];
    result.page.navigationDelegate = nil;
    [result.page stopLoading];
    [result close];
    result = nil;
}
