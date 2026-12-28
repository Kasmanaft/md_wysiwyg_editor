// "Do it in Claude": opens the Claude app with the text of a file as the prompt. Claude only fills it
// in. It isn't sent before someone presses Return there.
#import "web_view.h"

/// Claude cuts a longer prompt from a link without a word. See "claude://code/new" in the Claude app.
static const NSUInteger kMost = 14000;

static NSString *Escaped(NSString *s) {
    // A plus sign has to be escaped too, or Claude reads it as a space.
    return [s stringByAddingPercentEncodingWithAllowedCharacters:[NSCharacterSet characterSetWithCharactersInString:@"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"]] ?: @"";
}

/// The project a file belongs to: the nearest folder above it with a Git repository, or nil.
static NSString *ProjectOf(NSString *path) {
    if (!path.length || [path hasPrefix:[NotesFolder() stringByAppendingString:@"/"]] || [path isEqualToString:ScratchFile()]) return nil;
    for (NSString *at = path.stringByDeletingLastPathComponent; at.length > 1 && ![at isEqualToString:NSHomeDirectory()]; at = at.stringByDeletingLastPathComponent)
        if ([NSFileManager.defaultManager fileExistsAtPath:[at stringByAppendingPathComponent:@".git"]]) return at;
    return nil;
}

NSURL *ClaudeLink(NSString *kind, NSString *text, NSString *path, BOOL saved) {
    BOOL code = [kind isEqual:@"code"];
    if (text.length > kMost) {
        // Claude Code can read the file itself. A chat can't.
        if (!code || !path.length || !saved) return nil;
        text = [NSString stringWithFormat:@"Read %@ and do what it says.", path];
    }
    NSString *folder = code ? ProjectOf(path) : nil;
    return [NSURL URLWithString:[NSString stringWithFormat:@"claude://%@?q=%@%@", code ? @"code/new" : @"claude.ai/new", Escaped(text), folder ? [@"&folder=" stringByAppendingString:Escaped(folder)] : @""]];
}

static NSString *g_choice;
static NSPoint g_below;
NSString *ClaudeChoice(void) { return g_choice ?: (g_choice = [[Settings() stringForKey:@"Claude"] isEqual:@"chat"] ? @"chat" : @"code"); }

@implementation Page (Claude)

/// Returns "opened", "copied" if the text is too long for a link, or "missing" without the Claude app.
- (NSString *)handOver:(NSDictionary *)m {
    NSString *kind = m[@"kind"], *text = m[@"text"];
    if (![kind isKindOfClass:NSString.class] || ![text isKindOfClass:NSString.class]) return @"missing";
    NSURL *link = ClaudeLink(kind, text, m[@"path"], [m[@"saved"] boolValue]);
    if (!link) {
        CopyText(text);
        link = [NSURL URLWithString:[kind isEqual:@"code"] ? @"claude://code/new" : @"claude://claude.ai/new"];
    }
    if (Testing()) printf("would open %s\n", link.absoluteString.UTF8String);
    else if (![NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:link]) return @"missing";
    else [NSWorkspace.sharedWorkspace openURL:link];
    return link.query.length ? @"opened" : @"copied";
}

- (void)doInClaude:(id)s { [self run:@"md.claude(path)" with:@"code"]; }
- (void)askInChat:(id)s { [self run:@"md.claude(path)" with:@"chat"]; }

/// Choosing only changes the button. It doesn't open Claude yet.
- (void)chooseClaude:(NSMenuItem *)s {
    g_choice = s.representedObject;
    [Settings() setObject:g_choice forKey:@"Claude"];
    [self tell];
}

- (void)showClaudeMenu {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@""];
    for (NSArray *i in @[ @[ @"Do it in Claude", @"code" ], @[ @"Ask in a Claude chat", @"chat" ] ]) {
        NSMenuItem *item = [menu addItemWithTitle:i[0] action:@selector(chooseClaude:) keyEquivalent:@""];
        item.target = self;
        item.representedObject = i[1];
        item.state = [i[1] isEqual:ClaudeChoice()];
    }
    if (Testing()) { RememberMenu(menu); return; }
    dispatch_async(dispatch_get_main_queue(), ^{ [menu popUpMenuPositioningItem:nil atLocation:g_below inView:self.web.superview]; });
}
@end

/// Where the menu opens: just below the button.
void web_claude_at(float x, float bottom) { g_below = NSMakePoint(x, g_page.web.superview.bounds.size.height - bottom - 5); }
uint32_t web_asks_chat(void) { return [ClaudeChoice() isEqual:@"chat"]; }
