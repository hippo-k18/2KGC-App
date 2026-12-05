#import <XCTest/XCTest.h>
#import <UIKit/UIKit.h>

// Private XCTest event synthesis (the same classes WebDriverAgent uses for
// multi-touch), declared here so real, staggered fingers can be synthesised.
@interface XCPointerEventPath : NSObject
- (instancetype)initForTouchAtPoint:(CGPoint)point offset:(double)offset;
- (void)moveToPoint:(CGPoint)point atOffset:(double)offset;
- (void)liftUpAtOffset:(double)offset;
@end
@interface XCSynthesizedEventRecord : NSObject
- (instancetype)initWithName:(NSString *)name interfaceOrientation:(UIInterfaceOrientation)orientation;
- (void)addPointerEventPath:(XCPointerEventPath *)path;
- (BOOL)synthesizeWithError:(NSError **)error;
@end

@interface ThreeFinger : XCTestCase
@end

@implementation ThreeFinger

- (NSString *)env:(NSString *)k def:(NSString *)d {
  NSString *v = NSProcessInfo.processInfo.environment[k];
  return v.length ? v : d;
}

- (void)shot:(NSString *)name {
  NSString *out = [self env:@"OUT" def:@"/tmp"];
  [XCUIScreen.mainScreen.screenshot.PNGRepresentation
      writeToFile:[out stringByAppendingPathComponent:[name stringByAppendingString:@".png"]] atomically:YES];
}

- (XCUIApplication *)app {
  XCUIApplication *app = [[XCUIApplication alloc] initWithBundleIdentifier:@"tech.knowledgegraph.kgc.preview"];
  [app activate];
  return app;
}

- (BOOL)editorOpen:(XCUIApplication *)app {
  return [app.otherElements[@"Screenshot. Draw on it to mark the problem."] waitForExistenceWithTimeout:4]
      || [[app descendantsMatchingType:XCUIElementTypeAny] objectForKeyedSubscript:@"Comment"].exists;
}

/** Fingers land `stagger` s apart, stay `hold` s, lift `stagger` s apart, moving `jitter` pt. */
- (void)synth:(double)stagger hold:(double)hold jitter:(double)jitter {
  XCSynthesizedEventRecord *rec =
      [[NSClassFromString(@"XCSynthesizedEventRecord") alloc] initWithName:@"three fingers"
                                                    interfaceOrientation:UIInterfaceOrientationPortrait];
  CGFloat xs[3] = {120, 200, 280};
  CGFloat y = [[self env:@"Y" def:@"420"] doubleValue];
  for (int i = 0; i < 3; i++) {
    XCPointerEventPath *p = [[NSClassFromString(@"XCPointerEventPath") alloc]
        initForTouchAtPoint:CGPointMake(xs[i], y) offset:i * stagger];
    if (jitter > 0) [p moveToPoint:CGPointMake(xs[i] + jitter, y + jitter) atOffset:2 * stagger + hold / 2];
    [p liftUpAtOffset:2 * stagger + hold + i * stagger];
    [rec addPointerEventPath:p];
  }
  NSError *err = nil;
  BOOL ok = [rec synthesizeWithError:&err];
  XCTAssertTrue(ok, @"synthesis failed: %@", err);
}

- (void)testThreeFinger {
  // No XCUIApplication: Home animates, so waiting for the app to idle never ends.
  NSString *mode = [self env:@"MODE" def:@"tap"];
  NSString *tag = [self env:@"TAG" def:@"run"];
  [self shot:[NSString stringWithFormat:@"%@-before", tag]];
  if ([mode isEqualToString:@"tap"]) {
    // Three fingers down and up together, 0.1 s.
    [self synth:0 hold:0.1 jitter:0];
  } else if ([mode isEqualToString:@"stagger-tap"]) {
    [self synth:0.06 hold:0.12 jitter:3];
  } else if ([mode isEqualToString:@"hold0"]) {
    // Three fingers down together, held 1 s. (The synthesiser mangles fingers
    // that start at different offsets: a plain UIKit view sees only two.)
    [self synth:0 hold:1.0 jitter:2];
  } else if ([mode isEqualToString:@"hold"]) {
    [self synth:0.05 hold:1.0 jitter:2];
  } else if ([mode isEqualToString:@"scroll"]) {
    // A three-finger drag must not open it.
    XCSynthesizedEventRecord *rec = [[NSClassFromString(@"XCSynthesizedEventRecord") alloc]
        initWithName:@"three-finger drag" interfaceOrientation:UIInterfaceOrientationPortrait];
    CGFloat xs[3] = {120, 200, 280};
    for (int i = 0; i < 3; i++) {
      XCPointerEventPath *p = [[NSClassFromString(@"XCPointerEventPath") alloc]
          initForTouchAtPoint:CGPointMake(xs[i], 600) offset:0];
      [p moveToPoint:CGPointMake(xs[i], 300) atOffset:0.25];
      [p liftUpAtOffset:0.3];
      [rec addPointerEventPath:p];
    }
    NSError *err = nil;
    XCTAssertTrue([rec synthesizeWithError:&err], @"%@", err);
  }
  [NSThread sleepForTimeInterval:2.5];
  [self shot:[NSString stringWithFormat:@"%@-after", tag]];
  NSLog(@"T509RESULT mode=%@ tag=%@ done", mode, tag);
}
@end
