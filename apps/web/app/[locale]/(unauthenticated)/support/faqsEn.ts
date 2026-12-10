import type { FaqCategory } from "./faqsJa";

/** faqsJa.ts の英訳 (ja 以外の locale で出す)。事実は faqsJa.ts と同じ。カテゴリ・質問の順も揃える */
export const FAQS_EN: FaqCategory[] = [
  {
    category: "Account",
    questions: [
      {
        q: "How do I create an account?",
        a: 'Click the "Get started for free" button on the top page, or go to the "Sign up" page and enter your email address and password. Once you click the link in the confirmation email you receive after registering, you can start using the service right away.',
      },
      {
        q: "I forgot my password",
        a: 'On the login page, use the "Forgot your password?" link and enter your registered email address. You will receive an email with a link to reset your password, where you can set a new one. If the email does not arrive, please also check your spam folder.',
      },
      {
        q: "I want to delete my account",
        a: 'Select "Delete account" in the settings screen of My Page. When you delete your account, all of your data, including practice records, competition records, and team information, is permanently deleted and cannot be restored. We recommend backing up your data before deleting.',
      },
      {
        q: "Can I change my registered email address?",
        a: 'You can "Change email address" in the settings screen of My Page. When you enter a new email address, a confirmation email is sent. The change is completed when you click the confirmation link. You can keep logging in with your existing email address during the change.',
      },
      {
        q: "How do I edit my profile information?",
        a: 'Select "Edit profile" from My Page to change your name, club, specialty events, profile image, and more. Your profile information is also shown to team members, so entering accurate information helps communication go smoothly.',
      },
      {
        q: "I can't log in. What should I do?",
        a: "First, check that your email address and password are correct. Also check that Caps Lock is off and that you are not typing in full-width characters. If you still cannot log in, try resetting your password. If your account is locked, please contact us through the contact form.",
      },
    ],
  },
  {
    category: "Practice records",
    questions: [
      {
        q: "How do I add a practice record?",
        a: 'From the dashboard or the practice management page, click the "Add practice" button, enter the date, place, practice content, times, and so on, and save. You can record multiple sets for each event and combine the whole practice menu into a single record.',
      },
      {
        q: "How do I edit or correct a practice record?",
        a: 'On the practice management page, select the record you want to edit and click the "Edit" button. You can correct every item, including the date, place, times, and notes. Your changes take effect immediately, and the related best times are recalculated automatically.',
      },
      {
        q: "Can I delete a practice record?",
        a: 'On the practice management page, select the record you want to delete and click the "Delete" button. Please note that a deleted record cannot be restored. If you delete one by mistake, you will need to enter it again manually.',
      },
      {
        q: "What information can I record in a practice record?",
        a: "You can record the practice date and time, place, event, distance, time, number of sets, details of the practice menu, free-form notes, and more. You can also leave physical condition notes such as heart rate and condition, which helps when reviewing your training.",
      },
      {
        q: "Can I filter and search past practice records?",
        a: "Using the filter feature on the practice management page, you can narrow records down by period, event, place, and other conditions. This is useful for checking the practice history of a specific event or understanding your monthly practice volume. You can also combine multiple conditions.",
      },
      {
        q: "Is there a way to register practice records in bulk?",
        a: "A bulk registration feature is currently under development. For now, you need to add practice records one at a time. We plan to add CSV import and bulk import of past data in a future update.",
      },
    ],
  },
  {
    category: "Competition records",
    questions: [
      {
        q: "How do I register a competition record?",
        a: 'On the competition management page, click the "Add competition" button and enter the competition name, date, venue, pool type (short course / long course), and so on. After registering a competition, you can add entry events and result times individually.',
      },
      {
        q: "How do I manage entry events?",
        a: 'On the competition detail page, select "Add entry" to register the events you will swim and your entry times. Organizing your entry information before the competition makes preparation on the day smoother. Entry events can be added, changed, or deleted later.',
      },
      {
        q: "How do I register result times for a competition?",
        a: 'On the competition detail page, click the "Register result" button for each event in the entry list and enter the result time. You can also record preliminary and final times separately. When you register a result time, your best time is updated automatically.',
      },
      {
        q: "Are my best times updated automatically?",
        a: "Yes. When you register a time in a competition record or a practice record, the best time for each event is calculated and updated automatically. Short course and long course best times are managed separately. You can also overwrite a best time manually.",
      },
      {
        q: "Can I see a list of my past competition records?",
        a: "On the competition management page, you can view all the competitions you have taken part in as a list in chronological order. You can also narrow them down by competition name, date, or venue, and check the progression of your times for a specific event across competitions in a graph.",
      },
    ],
  },
  {
    category: "Team features",
    questions: [
      {
        q: "How do I create a team?",
        a: 'On the team management page, click the "Create team" button and enter the team name, description, activity location, and so on. The user who creates a team is automatically registered as an administrator (Admin). After creating it, you can generate an invitation link to invite members.',
      },
      {
        q: "How do I join a team?",
        a: 'On the team management page, select "Join team" and enter the invitation link or team ID shared by the team administrator. If join requests require approval, you become an official member after the administrator approves.',
      },
      {
        q: "What are the team roles (administrator, coach, member)?",
        a: 'There are three roles in a team. An "Administrator (Admin)" can perform all operations, including changing team settings and managing members. A "Coach" can view members\' records and enter records on behalf of members (proxy entry). A "Member" can manage their own records and view data shared within the team.',
      },
      {
        q: "How do I invite team members?",
        a: 'You can generate an invitation link from "Invite members" on the team settings page. Share this link by email, LINE, social media, and so on. Invitation links have an expiration date, and administrators can disable or regenerate a link at any time.',
      },
      {
        q: "How do I leave a team?",
        a: 'Select "Leave team" from the settings on the team detail page. Even if you leave, your personal practice records and competition records are kept as they are. However, you can no longer access data that was shared within the team. The last administrator of a team must assign another member as administrator before leaving.',
      },
      {
        q: "Can a coach enter records on behalf of members?",
        a: "Yes. Users with the coach or administrator role can enter practice records and competition records on behalf of team members. Records entered by proxy keep a note of who entered them, so transparency is maintained. This feature is especially convenient for coaches of junior swimmers.",
      },
    ],
  },
  {
    category: "Best times & goals",
    questions: [
      {
        q: "How are best times calculated?",
        a: "From all the times registered in practice records and competition records, the fastest time for each event and pool type (short course / long course) is automatically set as your best time. It is updated automatically every time you register a new record, so no manual management is needed.",
      },
      {
        q: "How do I set a target time?",
        a: "On the best time list page by event, you can set a target time for each event. Once you set a target time, the difference from your current best time and the achievement rate are shown, which helps you stay motivated. You can also set goals over multiple periods (short-, medium-, and long-term).",
      },
      {
        q: "Can I see the progression of my times in a graph?",
        a: "Yes. You can visually check the progression of your times for each event in a graph. Practice and competition times are shown in chronological order, which helps you see growth trends and peaking. You can also specify the period and compare multiple events.",
      },
      {
        q: "Are short course and long course best times managed separately?",
        a: "Yes. Short course (25m) and long course (50m) best times are managed independently. Because you can see an accurate best time for each pool type, it is also convenient for checking reference times when entering a competition.",
      },
    ],
  },
  {
    category: "Data management & security",
    questions: [
      {
        q: "Where is my data stored?",
        a: "All data is stored in Supabase's secure cloud database. Data is exchanged over encrypted connections (TLS/SSL) and is also appropriately encrypted at rest. The servers run on highly reliable infrastructure, and regular backups are made.",
      },
      {
        q: "Can I export my data?",
        a: "A data export feature is currently under development. In a future update, we plan to add the ability to download practice records and competition records in CSV and PDF formats. Update information will be announced on the news page.",
      },
      {
        q: "What happens to my personal data if I leave a team?",
        a: "Even if you leave a team, all of your personal data, such as practice records and competition records, is kept. Leaving a team only deletes the link to the team. Your personal best times and goal settings are not affected.",
      },
      {
        q: "Is my data backed up?",
        a: "Yes. The system makes regular automatic backups of the database. We have a setup that allows data to be restored in the event of a failure. Personal backups by users will be supported along with the provision of the export feature in the future.",
      },
      {
        q: "If I delete my account, is my data completely erased?",
        a: "Yes. When you delete your account, all related personal data (practice records, competition records, profile information, and team memberships) is permanently deleted. Deletion is irreversible and the data cannot be restored. Please check carefully beforehand that there is no data you need.",
      },
      {
        q: "How is my personal information handled? What about privacy?",
        a: "To protect your personal information appropriately, SwimHub manages data in accordance with its Privacy Policy. The information we collect is limited to the minimum necessary to provide and improve the service. Please see the Privacy Policy page for details. We do not provide personal information to third parties except where required by law.",
      },
    ],
  },
  {
    category: "Pricing & plans",
    questions: [
      {
        q: "Does it cost anything?",
        a: "You can use all the basic features for free on the Free plan. If you upgrade to the Premium plan (¥500 per month / ¥5,000 per year), additional features become available, such as removing the Split-time / PracticeTime limits and uploading images and videos. Premium comes with a 7-day free trial.",
      },
      {
        q: "What is the difference between the Free plan and the Premium plan?",
        a: "On the Free plan you can use all the basic features, such as practice records, competition records, the best time table, team features, and goal management, but there are limits of up to 3 Split-times per record and up to 18 PracticeTimes per practice log, and image and video uploads are not available. On the Premium plan these limits are removed and you can use all features without limits.",
      },
      {
        q: "What is the Premium plan pricing?",
        a: "It costs ¥500 per month or ¥5,000 per year. The annual plan saves you the equivalent of 2 months compared with the monthly price. There is a 7-day free trial on first registration, and you can cancel at any time during the trial without being charged. See the pricing page for details.",
      },
    ],
  },
  {
    category: "Other",
    questions: [
      {
        q: "Which browsers are supported?",
        a: "SwimHub supports the latest versions of Google Chrome, Safari, Firefox, and Microsoft Edge. You can also use it from a smartphone browser. For the best experience, please keep your browser updated to the latest version. Internet Explorer (IE) is not supported.",
      },
      {
        q: "Is there a mobile app?",
        a: "Currently only the web app is available, but we are developing mobile apps for iOS and Android. The mobile apps are planned to include features unique to smartphones, such as push notifications and offline support. We will announce the release on the news page and by email.",
      },
      {
        q: "I want to report a bug",
        a: "Please report the details of the bug from the contact page. If you include the URL of the screen where it occurred, the steps you took, any error message, and the browser you used, we can respond more quickly. We will investigate and fix it as soon as possible.",
      },
      {
        q: "How can I send a feature request or feedback?",
        a: 'Please contact us from the contact page as a "Feature request". We use feedback from our users to decide development priorities. We read every request we receive and use it as a reference for future updates.',
      },
    ],
  },
];
