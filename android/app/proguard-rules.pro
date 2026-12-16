# Clover SDK classes are reached by name at run time (reflection): keep them all
-keep class com.clover.** { *; }
-keep interface com.clover.** { *; }
-dontwarn com.clover.**
# Our bridge methods are called from the web page
-keepclassmembers class com.getfixro.washpass.** { @android.webkit.JavascriptInterface <methods>; }
-keep class com.getfixro.washpass.** { *; }
-dontwarn **
