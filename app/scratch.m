// The scratch window: a small editor that stays in front of other apps, to put a reply together while
// reading a long answer.
#import "web_view.h"

/// Closing only hides it, and Escape does nothing, so that the text stays at hand.
@interface ScratchPanel : NSPanel
@end
@implementation ScratchPanel
- (BOOL)canBecomeKeyWindow { return YES; }
- (BOOL)canBecomeMainWindow { return NO; }
- (void)cancelOperation:(id)s {}
- (void)close {
    [super close];
    if (NSApp.active) [g_page takeKeysBack];
}
@end

@implementation Page (Scratch)

- (void)showScratch:(id)s {
    if (!self.panel) [self makeScratch];
    // The menu command also puts it away again.
    if (self.panel.keyWindow) { [self.panel orderOut:nil]; [self takeKeysBack]; return; }
    [self.panel makeKeyAndOrderFront:nil];
    [self.panel makeFirstResponder:self.scratch];
    [self run:@"md.begin()" with:@"" in:self.scratch];
}

- (void)makeScratch {
    if (![NSFileManager.defaultManager fileExistsAtPath:ScratchFile()]) {
        [NSFileManager.defaultManager createDirectoryAtPath:SupportFolder() withIntermediateDirectories:YES attributes:nil error:nil];
        [NSData.data writeToFile:ScratchFile() atomically:YES];
    }
    NSPanel *panel = [[ScratchPanel alloc] initWithContentRect:NSMakeRect(0, 0, 440, 520) styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable | NSWindowStyleMaskFullSizeContentView | NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:YES];
    panel.title = @"Scratch";
    panel.titlebarAppearsTransparent = YES;
    panel.releasedWhenClosed = NO;
    panel.hidesOnDeactivate = NO;
    panel.floatingPanel = YES;
    panel.collectionBehavior = NSWindowCollectionBehaviorMoveToActiveSpace | NSWindowCollectionBehaviorFullScreenAuxiliary;
    panel.backgroundColor = NSColor.textBackgroundColor;
    panel.minSize = NSMakeSize(320, 260);
    PageView *web = [[PageView alloc] initWithFrame:NSZeroRect configuration:self.configuration];
    web.navigationDelegate = self;
    web.pageZoom = web_zoom();
    [web setValue:@NO forKey:@"drawsBackground"];
    web.translatesAutoresizingMaskIntoConstraints = NO;
    [panel.contentView addSubview:web];
    NSLayoutGuide *room = panel.contentLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[ [web.leadingAnchor constraintEqualToAnchor:panel.contentView.leadingAnchor], [web.trailingAnchor constraintEqualToAnchor:panel.contentView.trailingAnchor], [web.topAnchor constraintEqualToAnchor:room.topAnchor], [web.bottomAnchor constraintEqualToAnchor:panel.contentView.bottomAnchor] ]];
    self.scratch = web;
    self.panel = panel;
    [panel center];
    if (!Testing()) [panel setFrameAutosaveName:@"Scratch"];
    [web loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"mdeditor://app/editor/scratch.html"]]];
}
@end
