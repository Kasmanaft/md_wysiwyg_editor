// Favourites, archived files, and files from outside the notes folder that were opened. The files
// themselves aren't touched, because Claude and other apps would remove a mark inside them.
#import "web_view.h"

/// For each path: "opened" in milliseconds since 1970, "marks" such as "FA", and "link", with which
/// macOS finds the file again after someone renamed or moved it in Finder.
static NSMutableDictionary<NSString *, NSMutableDictionary *> *g_marks;

static NSString *Store(void) { return [SupportFolder() stringByAppendingPathComponent:@"Files.plist"]; }

static NSMutableDictionary<NSString *, NSMutableDictionary *> *Marks(void) {
    if (g_marks) return g_marks;
    g_marks = [NSMutableDictionary dictionary];
    NSData *data = [NSData dataWithContentsOfFile:Store()];
    NSDictionary *was = data ? [NSPropertyListSerialization propertyListWithData:data options:NSPropertyListMutableContainers format:nil error:nil] : nil;
    if ([was isKindOfClass:NSDictionary.class]) [g_marks addEntriesFromDictionary:was];
    return g_marks;
}

static void Keep(void) {
    [NSFileManager.defaultManager createDirectoryAtPath:SupportFolder() withIntermediateDirectories:YES attributes:nil error:nil];
    [[NSPropertyListSerialization dataWithPropertyList:Marks() format:NSPropertyListBinaryFormat_v1_0 options:0 error:nil] writeToFile:Store() atomically:YES];
}

static NSData *LinkTo(NSString *path) { return [[NSURL fileURLWithPath:path] bookmarkDataWithOptions:NSURLBookmarkCreationMinimalBookmark includingResourceValuesForKeys:nil relativeToURL:nil error:nil]; }

static NSMutableDictionary *MarksOf(NSString *path) {
    NSMutableDictionary *m = Marks()[path];
    if (!m) Marks()[path] = m = [NSMutableDictionary dictionary];
    if (!m[@"link"]) m[@"link"] = LinkTo(path);
    return m;
}

BOOL HasMark(NSString *path, NSString *mark) { return path && [Marks()[path][@"marks"] containsString:mark]; }

void SetMark(NSString *path, NSString *mark, BOOL on) {
    if (!IsMarkdown(path)) return;
    NSMutableDictionary *m = MarksOf(path);
    NSString *others = [m[@"marks"] ?: @"" stringByReplacingOccurrencesOfString:mark withString:@""];
    m[@"marks"] = on ? [others stringByAppendingString:mark] : others;
    Keep();
}

void Opened(NSString *path) {
    if (!IsMarkdown(path) || [path isEqualToString:ScratchFile()] || ![NSFileManager.defaultManager fileExistsAtPath:path]) return;
    MarksOf(path)[@"opened"] = @((int64_t)(NSDate.date.timeIntervalSince1970 * 1000));
    Keep();
}

void MarksMoved(NSString *from, NSString *to) {
    NSMutableDictionary *m = Marks()[from];
    // A file that leaves the notes folder would otherwise be gone from the sidebar.
    if (!m && ![to hasPrefix:[NotesFolder() stringByAppendingString:@"/"]]) m = [NSMutableDictionary dictionary];
    if (!m) return;
    m[@"link"] = LinkTo(to);
    [Marks() removeObjectForKey:from];
    Marks()[to] = m;
    Keep();
}

void ForgetMarks(NSString *path) {
    if (!Marks()[path]) return;
    [Marks() removeObjectForKey:path];
    Keep();
}

/// Looks for files that aren't at their place any more. A file in the Trash is not one of them.
static void FindMoved(void) {
    NSFileManager *files = NSFileManager.defaultManager;
    for (NSString *path in Marks().allKeys) {
        if ([files fileExistsAtPath:path] || !Marks()[path][@"link"]) continue;
        NSURL *now = [NSURL URLByResolvingBookmarkData:Marks()[path][@"link"] options:NSURLBookmarkResolutionWithoutUI | NSURLBookmarkResolutionWithoutMounting relativeToURL:nil bookmarkDataIsStale:nil error:nil];
        if (now && IsMarkdown(now.path) && ![now.path isEqualToString:path] && ![now.path containsString:@"/.Trash/"] && !Marks()[now.path] && [files fileExistsAtPath:now.path]) MarksMoved(path, now.path);
    }
}

NSString *AllMarks(void) {
    FindMoved();
    NSMutableString *all = [NSMutableString string];
    [Marks() enumerateKeysAndObjectsUsingBlock:^(NSString *path, NSDictionary *m, BOOL *stop) {
        if ([path rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].length) return;
        [all appendFormat:@"%@\t%lld\t%@\n", path, [m[@"opened"] longLongValue], m[@"marks"] ?: @""];
    }];
    return all;
}

NSSet<NSString *> *OutsideFolders(void) {
    NSMutableSet *folders = [NSMutableSet set];
    NSString *notes = [NotesFolder() stringByAppendingString:@"/"];
    for (NSString *path in Marks()) if (![path hasPrefix:notes]) [folders addObject:path.stringByDeletingLastPathComponent];
    return folders;
}
